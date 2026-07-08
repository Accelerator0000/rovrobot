#include "mavlink_transport.h"
#include "usart.h"
#include <string.h>

/* ========== Parse ring buffer (for mavlink_task local parsing) ========== */
#define PARSE_BUF_SIZE  1024
static uint8_t  rx_dma_buf[PARSE_BUF_SIZE];           /* DMA writes here */
static uint8_t  rx_ring_buf[PARSE_BUF_SIZE];          /* Protocol reads from here */
static volatile uint16_t rx_head = 0;                  /* DMA write position */
static volatile uint16_t rx_tail = 0;                  /* Protocol read position */

/* ========== Forward ring buffer (raw bytes to PC via W5500) ========== */
#define FWD_BUF_SIZE   2048
static uint8_t  fwd_ring_buf[FWD_BUF_SIZE];
static volatile uint16_t fwd_head = 0;
static volatile uint16_t fwd_tail = 0;


extern DMA_HandleTypeDef hdma_usart1_rx;

/* ------------------------------------------------------------------ */
void mavlink_transport_init(void)
{
  /* Start UART DMA reception with IDLE detection */
  HAL_UARTEx_ReceiveToIdle_DMA(&huart1, rx_dma_buf, PARSE_BUF_SIZE);
  /* Disable half-transfer interrupt (we only care about full/IDLE) */
  __HAL_DMA_DISABLE_IT(&hdma_usart1_rx, DMA_IT_HT);
}

/* ------------------------------------------------------------------ */
/* UART RX Event callback: IDLE line or buffer full                    */
void HAL_UARTEx_RxEventCallback(UART_HandleTypeDef *huart, uint16_t Size)
{
  if (huart != &huart1 || Size == 0) return;

  for (uint16_t i = 0; i < Size; i++)
  {
    uint8_t byte = rx_dma_buf[i];

    /* 1. Copy to parse ring buffer */
    rx_ring_buf[rx_head] = byte;
    rx_head = (rx_head + 1) % PARSE_BUF_SIZE;
    if (rx_head == rx_tail) {
      /* Overflow: advance tail to keep buffer valid */
      rx_tail = (rx_tail + 1) % PARSE_BUF_SIZE;
    }

    /* 2. Copy to forward ring buffer */
    fwd_ring_buf[fwd_head] = byte;
    fwd_head = (fwd_head + 1) % FWD_BUF_SIZE;
    if (fwd_head == fwd_tail) {
      fwd_tail = (fwd_tail + 1) % FWD_BUF_SIZE;
    }
  }
  /* Restart DMA receive for next batch */
  HAL_UARTEx_ReceiveToIdle_DMA(&huart1, rx_dma_buf, PARSE_BUF_SIZE);
  __HAL_DMA_DISABLE_IT(&hdma_usart1_rx, DMA_IT_HT);
}

/* ------------------------------------------------------------------ */
/* TX complete callback                                                */

/* ------------------------------------------------------------------ */
/* Read one byte for MAVLink parsing                                   */
int mavlink_read_byte(uint8_t *byte)
{
  if (rx_head == rx_tail) return 0;
  *byte = rx_ring_buf[rx_tail];
  rx_tail = (rx_tail + 1) % PARSE_BUF_SIZE;
  return 1;
}

/* ------------------------------------------------------------------ */
/* Number of bytes available for raw forwarding to PC                  */
uint16_t mavlink_forward_available(void)
{
  uint16_t head = fwd_head;
  uint16_t tail = fwd_tail;
  if (head >= tail)
    return head - tail;
  else
    return (FWD_BUF_SIZE - tail) + head;
}

/* ------------------------------------------------------------------ */
/* Read one byte for PC forwarding                                     */
int mavlink_forward_read(uint8_t *byte)
{
  if (fwd_head == fwd_tail) return 0;
  *byte = fwd_ring_buf[fwd_tail];
  fwd_tail = (fwd_tail + 1) % FWD_BUF_SIZE;
  return 1;
}

/* ------------------------------------------------------------------ */
/* Blocking single-byte send (for debug)                               */
void mavlink_send_byte(uint8_t byte)
{
  HAL_UART_Transmit(&huart1, &byte, 1, 2);
}

/* ------------------------------------------------------------------ */
/* Send MAVLink message via USART1 DMA                                 */
int mavlink_send_msg(const uint8_t *buf, uint16_t len)
{
  /* Debug: toggle PB11 to confirm we enter this function */
  HAL_GPIO_TogglePin(GPIOB, GPIO_PIN_11);

  /* Direct register write (bypass HAL to avoid state machine issues) */
  uint16_t i;
  for (i = 0; i < len; i++) {
    while (!(USART1->ISR & USART_ISR_TXE)) {}
    USART1->TDR = buf[i];
  }
  while (!(USART1->ISR & USART_ISR_TC)) {}

  /* Debug: toggle PB11 again to confirm send completed */
  HAL_GPIO_TogglePin(GPIOB, GPIO_PIN_11);
  return 0;
}

