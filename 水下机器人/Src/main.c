/* USER CODE BEGIN Header */
/**
  * file: main.c (G431 adapted) - Underwater ROV G4 Bridge
  * MCU:  STM32G431CBT6
  * Roles:
  *   USART1(PA9/PA10)  <--> V6X Flight Controller (MAVLink)
  *   W5500(SPI1)       <--> PC (TCP raw MAVLink bridge)
  * Clock: HSE 8MHz -> PLL @168MHz
  */
/* USER CODE END Header */
#include "main.h"
#include "spi.h"
#include "gpio.h"
#include "usart.h"
#include "dma.h"
#include "tim.h"

/* USER CODE BEGIN Includes */
#include "wizchip_conf.h"
#include "socket.h"
#include "w5500.h"
#include "mavlink_task.h"
#include "mavlink_transport.h"
#include <stdio.h>
#include <string.h>
#include <stdlib.h>


/* USER CODE END Includes */

/* USER CODE BEGIN PFP */
void SystemClock_Config(void);
/* USER CODE END PFP */

/* USER CODE BEGIN PD */
#define SOCK_TCPC             1
/* USER CODE END PD */

/* USER CODE BEGIN PM */
/* Pin mapping for G431CBT6:
   W5500: PA5(SCK), PA6(MISO), PA7(MOSI), PA4(CS), PB0(RST)
   V6X:   PA9(USART1_TX), PA10(USART1_RX) @115200
*/
/* USER CODE END PM */

/* USER CODE BEGIN PV */
uint8_t  remote_ip[4] = {192,168,1,100};
uint8_t  Gateway_ip[4] = {192,168,1,1};
uint8_t  Board_ip[4] = {192,168,1,55};

uint16_t local_port = 8888;
uint16_t remote_port = 8888;

uint8_t RevBuf[2048];
uint16_t Len, Net_Status;

/* Status send interval timer */
static uint32_t last_status_send = 0;
/* USER CODE END PV */
/* Open-loop velocity profile */
typedef enum { PROFILE_IDLE, PROFILE_ACCEL, PROFILE_CRUISE, PROFILE_DECEL, PROFILE_STOP } profile_state_t;
static profile_state_t profile_state = PROFILE_IDLE;
static uint32_t profile_start_ms = 0;
static float profile_target_m = 0.0f;
static int16_t profile_axis_x = 0;
static int16_t profile_axis_y = 0;

/* Open-loop velocity profile: accel->cruise->decel->stop */
static void profile_run(void) {
  static uint32_t last_run = 0;
  uint32_t now = HAL_GetTick();
  if (now - last_run < 50) return; last_run = now;
  if (profile_state == PROFILE_IDLE) return;
  uint32_t elapsed = now - profile_start_ms;
  if (profile_state == PROFILE_ACCEL) {
    if (elapsed >= 2000) { profile_state = PROFILE_CRUISE; elapsed = 2000; }
    float ratio = (float)elapsed / 2000.0f;
    int16_t speed = (int16_t)(ratio * 600.0f);
    if (speed < 50) speed = 50;
    if (profile_axis_x) mavlink_cmd_manual_control(profile_axis_x > 0 ? speed : -speed, 0, 0, 0);
    else mavlink_cmd_manual_control(0, profile_axis_y > 0 ? speed : -speed, 0, 0);
  } else if (profile_state == PROFILE_CRUISE) {
    float cruise_s = profile_target_m / 0.6f;
    if (elapsed >= 2000 + (uint32_t)(cruise_s * 1000.0f)) { profile_state = PROFILE_DECEL; }
    if (profile_axis_x) mavlink_cmd_manual_control(profile_axis_x > 0 ? 600 : -600, 0, 0, 0);
    else mavlink_cmd_manual_control(0, profile_axis_y > 0 ? 600 : -600, 0, 0);
  } else if (profile_state == PROFILE_DECEL) {
    float cruise_s = profile_target_m / 0.6f;
    uint32_t decel_start = 2000 + (uint32_t)(cruise_s * 1000.0f);
    uint32_t decel_elapsed = elapsed > decel_start ? elapsed - decel_start : 0;
    if (decel_elapsed >= 2000) { mavlink_cmd_manual_control(0, 0, 0, 0); profile_state = PROFILE_STOP; return; }
    float ratio = 1.0f - (float)decel_elapsed / 2000.0f;
    int16_t speed = (int16_t)(ratio * 600.0f);
    if (speed < 50) speed = 50;
    if (profile_axis_x) mavlink_cmd_manual_control(profile_axis_x > 0 ? speed : -speed, 0, 0, 0);
    else mavlink_cmd_manual_control(0, profile_axis_y > 0 ? speed : -speed, 0, 0);
  } else if (profile_state == PROFILE_STOP) {
    mavlink_cmd_manual_control(0, 0, 0, 0);
    profile_state = PROFILE_IDLE;
  }
}

/* Forward declarations */
static void handle_pc_command(uint8_t *buf, uint16_t len);
static void profile_run(void);


int main(void)
{
  HAL_Init();
  SystemClock_Config();

  MX_GPIO_Init();
  MX_SPI1_Init();
  MX_DMA_Init();
  MX_USART1_UART_Init();
  MX_TIM7_Init();

  /* USER CODE BEGIN 2 */
  W5500_ChipInit();
  mavlink_task_init();
  /* Wait for V6X flight controller to boot up */
  HAL_Delay(3000);
  /* USER CODE END 2 */

  while (1)
  {
    /* ========== 1. W5500 TCP state machine ========== */
    Net_Status = getSn_SR(SOCK_TCPC);

    switch(Net_Status)
    {
    case SOCK_CLOSED:
      socket(SOCK_TCPC, Sn_MR_TCP, local_port, Sn_MR_ND);
      break;

    case SOCK_INIT:
      connect(SOCK_TCPC, remote_ip, remote_port);
      break;

    case SOCK_ESTABLISHED:
      if(getSn_IR(SOCK_TCPC) & Sn_IR_CON)
      {
        setSn_IR(SOCK_TCPC, Sn_IR_CON);
      }

      /* ---- 1a. Parse PC commands or forward raw to V6X (USART1) ---- */
      Len = getSn_RX_RSR(SOCK_TCPC);
      if(Len > 0)
      {
        if (Len > sizeof(RevBuf) - 2) Len = sizeof(RevBuf) - 2;  /* leave room for null terminator */
        recv(SOCK_TCPC, RevBuf, Len);
        RevBuf[Len] = 0;
        /* Parse PC command (extracted to helper) */
        handle_pc_command(RevBuf, Len);
      }

      /* ---- 1b. Send V6X formatted status to PC ---- */
      if (HAL_GetTick() - last_status_send > 50)   /* 50ms = 20Hz smooth update */
      {
        char sbuf[160];
        int n;
        if (v6x.online) {
          n = snprintf(sbuf, sizeof(sbuf),
            "[V6X] roll=%.1f pitch=%.1f yaw=%.1f lat=%.4f lon=%.4f alt=%.1f vx=%.2f vy=%.2f vz=%.2f mode=0x%02x status=%d\n\r",
            (double)v6x.roll, (double)v6x.pitch, (double)v6x.yaw,
            (double)v6x.lat / 1e7, (double)v6x.lon / 1e7,
            (double)v6x.relative_alt / 1e3,
            (double)v6x.vx, (double)v6x.vy, (double)v6x.vz,
            v6x.base_mode, v6x.system_status);
        } else {
          n = snprintf(sbuf, sizeof(sbuf),
            "[V6X] waiting for heartbeat...\n\r");
        }
        if (n > 0) {
          if (n > (int)sizeof(sbuf)) n = sizeof(sbuf);
          send(SOCK_TCPC, (uint8_t*)sbuf, n);
        }
        last_status_send = HAL_GetTick();
      }
      break;

    case SOCK_CLOSE_WAIT:
      close(SOCK_TCPC);
      break;
    }

    /* ========== 2. MAVLink task (parse V6X data, send heartbeat) ========== */
    mavlink_task_run();

    /* ========== 3. Open-loop velocity profile ========== */
    profile_run();

    HAL_Delay(1);
  }
}

/**
 * Parse a command received from PC via W5500 TCP.
 * CMD:<name>[:<arg1>[:<arg2>]]  or  forward raw to V6X.
 */
static void handle_pc_command(uint8_t *buf, uint16_t len)
{
  char *p, *arg1, *arg2, *colon, *q;
  int ch, pct;

  /* Toggle PB11 to confirm command received */
  HAL_GPIO_TogglePin(GPIOB, GPIO_PIN_11);
  HAL_GPIO_TogglePin(GPIOB, GPIO_PIN_11);

  if (strncmp((char*)buf, "GAMEPAD:", 8) == 0) {
    int16_t gx=0, gy=0, gz=0, gr=0;
    sscanf((char*)buf+8, "%hd:%hd:%hd:%hd", &gx, &gy, &gz, &gr);
    mavlink_cmd_manual_control(gx, gy, gz, gr);
    return;
  }

  if (strncmp((char*)buf, "CMD:", 4) != 0) {
    HAL_UART_Transmit(&huart1, buf, len, 100);
    return;
  }

  p = (char*)buf + 4;
  arg1 = 0; arg2 = 0;
  colon = strchr(p, ':');
  if (colon) { *colon = 0; arg1 = colon + 1; }
  colon = arg1 ? strchr(arg1, ':') : 0;
  if (colon) { *colon = 0; arg2 = colon + 1; }

  q = arg2 ? arg2 : (arg1 ? arg1 : p);
  while (*q) {
    if (*q == '\r' || *q == '\n') { *q = 0; break; }
    q++;
  }

  if      (strcmp(p, "ARM")    == 0)               { mavlink_cmd_arm(); }
  else if (strcmp(p, "DISARM") == 0)               { mavlink_cmd_disarm(); }
  else if (strcmp(p, "STOP")   == 0)               { profile_state = PROFILE_IDLE; mavlink_cmd_manual_control(0,0,0,0); } else if (strcmp(p, "STOP")   == 0)               { mavlink_cmd_stop_all(); }
  else if (strcmp(p, "MOTOR")  == 0 && arg1 && arg2) {
    ch = atoi(arg1); pct = atoi(arg2);
    if (ch >= 0 && ch < 8 && pct >= 0 && pct <= 100) {
      mavlink_cmd_motor_test((uint8_t)ch, (int16_t)pct);
    }
  }
  else if (strcmp(p, "SET_MODE") == 0 && arg1) { mavlink_cmd_set_mode((uint32_t)atoi(arg1)); }
    else if (strcmp(p, "DEPTH") == 0 && arg1)       { mavlink_cmd_set_depth((float)atof(arg1)); }
  else if (strcmp(p, "FORWARD") == 0 && arg1)    { profile_target_m = (float)atof(arg1); profile_axis_x = 600; profile_axis_y = 0; profile_start_ms = HAL_GetTick(); profile_state = PROFILE_ACCEL; }
  else if (strcmp(p, "BACK") == 0 && arg1)       { profile_target_m = (float)atof(arg1); profile_axis_x = -600; profile_axis_y = 0; profile_start_ms = HAL_GetTick(); profile_state = PROFILE_ACCEL; }
  else if (strcmp(p, "LEFT") == 0 && arg1)       { profile_target_m = (float)atof(arg1); profile_axis_x = 0; profile_axis_y = -600; profile_start_ms = HAL_GetTick(); profile_state = PROFILE_ACCEL; }
  else if (strcmp(p, "RIGHT") == 0 && arg1)      { profile_target_m = (float)atof(arg1); profile_axis_x = 0; profile_axis_y = 600; profile_start_ms = HAL_GetTick(); profile_state = PROFILE_ACCEL; }
}

void SystemClock_Config(void)
{
  RCC_OscInitTypeDef RCC_OscInitStruct = {0};
  RCC_ClkInitTypeDef RCC_ClkInitStruct = {0};

  /* HSE 8MHz, PLL: 8MHz * 42 / 2 = 168MHz */
  RCC_OscInitStruct.OscillatorType = RCC_OSCILLATORTYPE_HSE;
  RCC_OscInitStruct.HSEState = RCC_HSE_ON;
  RCC_OscInitStruct.PLL.PLLState = RCC_PLL_ON;
  RCC_OscInitStruct.PLL.PLLSource = RCC_PLLSOURCE_HSE;
  RCC_OscInitStruct.PLL.PLLM = RCC_PLLM_DIV1;
  RCC_OscInitStruct.PLL.PLLN = 42;
  RCC_OscInitStruct.PLL.PLLP = RCC_PLLP_DIV7;
  RCC_OscInitStruct.PLL.PLLQ = RCC_PLLQ_DIV2;
  RCC_OscInitStruct.PLL.PLLR = RCC_PLLR_DIV2;
  if (HAL_RCC_OscConfig(&RCC_OscInitStruct) != HAL_OK)
  {
    Error_Handler();
  }

  RCC_ClkInitStruct.ClockType = RCC_CLOCKTYPE_HCLK | RCC_CLOCKTYPE_SYSCLK
                              | RCC_CLOCKTYPE_PCLK1 | RCC_CLOCKTYPE_PCLK2;
  RCC_ClkInitStruct.SYSCLKSource = RCC_SYSCLKSOURCE_PLLCLK;
  RCC_ClkInitStruct.AHBCLKDivider = RCC_SYSCLK_DIV1;
  RCC_ClkInitStruct.APB1CLKDivider = RCC_HCLK_DIV2;
  RCC_ClkInitStruct.APB2CLKDivider = RCC_HCLK_DIV1;

  if (HAL_RCC_ClockConfig(&RCC_ClkInitStruct, FLASH_LATENCY_5) != HAL_OK)
  {
    Error_Handler();
  }
}

void Error_Handler(void)
{
  while (1) {}
}
