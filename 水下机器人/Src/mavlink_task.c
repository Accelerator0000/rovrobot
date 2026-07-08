#include "mavlink_task.h"
#include "mavlink_transport.h"

/* Tell MAVLink helpers we use one comm channel */
#define MAVLINK_COMM_NUM_BUFFERS    1

/* ARMCC v5 needs this for anonymous unions/structs in MAVLink headers */
#pragma anon_unions
/* Suppress harmless MAVLink enum-out-of-int-range warnings on ARMCC */
#pragma diag_suppress 66
#include "common/mavlink.h"

#include <string.h>

/* ------------------------------------------------------------------ */
/* Global state                                                        */
v6x_state_t v6x = {0};

/* Consecutive missed heartbeats before marking offline */
static uint8_t _missed_hb = 0;
#define MISSED_HB_THRESHOLD  10

/* Internal state */
static mavlink_message_t _msg;
static uint8_t           _tx_buf[MAVLINK_MAX_PACKET_LEN];
static uint32_t          _last_hb_send = 0;
static mavlink_status_t  _parse_status;


#define MAVLINK_COMM_0  0

/* ------------------------------------------------------------------ */
/* Init                                                                */
void mavlink_task_init(void)
{
    mavlink_transport_init();
    memset(&v6x, 0, sizeof(v6x));
}

/* ------------------------------------------------------------------ */
void mavlink_task_run(void)
{
    uint32_t now = HAL_GetTick();
    uint8_t  byte;

    /* ---- 1. Parse all incoming bytes from V6X ---- */
    while (mavlink_read_byte(&byte))
    {
        if (mavlink_parse_char(MAVLINK_COMM_0, byte, &_msg, &_parse_status))
        {
            switch (_msg.msgid)
            {
            case MAVLINK_MSG_ID_HEARTBEAT:
                if (_msg.sysid == 1) {
                    mavlink_heartbeat_t hb;
                    mavlink_msg_heartbeat_decode(&_msg, &hb);
                    v6x.online        = 1;
                    v6x.last_hb_ms    = now;
                    v6x.system_status = hb.system_status;
                    v6x.base_mode     = hb.base_mode;
                    v6x.custom_mode   = hb.custom_mode;
                }
                break;

            case MAVLINK_MSG_ID_ATTITUDE: {
                mavlink_attitude_t att;
                mavlink_msg_attitude_decode(&_msg, &att);
                v6x.roll  = att.roll  * 57.2958f;
                v6x.pitch = att.pitch * 57.2958f;
                v6x.yaw   = att.yaw   * 57.2958f;
                break;
            }

            case MAVLINK_MSG_ID_GLOBAL_POSITION_INT: {
                mavlink_global_position_int_t pos;
                mavlink_msg_global_position_int_decode(&_msg, &pos);
                v6x.lat          = pos.lat;
                v6x.lon          = pos.lon;
                v6x.alt          = pos.alt;
                v6x.relative_alt = pos.relative_alt;
                v6x.vx           = pos.vx * 0.01f;  /* cm/s -> m/s */
                v6x.vy           = pos.vy * 0.01f;
                v6x.vz           = pos.vz * 0.01f;
                break;
            }

            default:
                break;
            }
        }
    }

    /* ---- 2. Heartbeat timeout detection ---- */
    if (v6x.online && (now - v6x.last_hb_ms > 8000)) {
        _missed_hb++;
        if (_missed_hb >= MISSED_HB_THRESHOLD) {
            v6x.online = 0;
            _missed_hb = 0;
        }
    } else {
        _missed_hb = 0;
    }

    /* ---- 3. Send periodic heartbeat ---- */
    if (now - _last_hb_send > 1000) {
        mavlink_msg_heartbeat_pack(
            2, 195, &_msg,
            MAV_TYPE_ONBOARD_CONTROLLER,
            MAV_AUTOPILOT_INVALID,
            MAV_MODE_FLAG_CUSTOM_MODE_ENABLED, 0,
            MAV_STATE_ACTIVE);
        uint16_t len = mavlink_msg_to_send_buffer(_tx_buf, &_msg);
        mavlink_send_msg(_tx_buf, len);
        _last_hb_send = now;
    }

    
}

/* ==================== Command Helpers ==================== */

void mavlink_cmd_arm(void)
{
    mavlink_msg_command_long_pack(
        2, 195, &_msg,
        1, 1,
        MAV_CMD_COMPONENT_ARM_DISARM,
        0,
        1, 0, 0, 0, 0, 0, 0);
    uint16_t len = mavlink_msg_to_send_buffer(_tx_buf, &_msg);
    mavlink_send_msg(_tx_buf, len);
}

void mavlink_cmd_disarm(void)
{
    mavlink_msg_command_long_pack(
        2, 195, &_msg,
        1, 1,
        MAV_CMD_COMPONENT_ARM_DISARM,
        0,
        0, 0, 0, 0, 0, 0, 0);
    uint16_t len = mavlink_msg_to_send_buffer(_tx_buf, &_msg);
    mavlink_send_msg(_tx_buf, len);
}

void mavlink_cmd_set_mode(uint32_t custom_mode)
{
    mavlink_msg_set_mode_pack(
        2, 195, &_msg,
        1,
        MAV_MODE_FLAG_CUSTOM_MODE_ENABLED,
        custom_mode);
    uint16_t len = mavlink_msg_to_send_buffer(_tx_buf, &_msg);
    mavlink_send_msg(_tx_buf, len);
}

void mavlink_cmd_manual_control(int16_t x, int16_t y, int16_t z, int16_t r)
{
    mavlink_msg_manual_control_pack(
        2, 195, &_msg,
        1,
        x, y, z, r,
        0, 0, 0,
        0, 0, 0, 0, 0, 0, 0, 0);
    uint16_t len = mavlink_msg_to_send_buffer(_tx_buf, &_msg);
    mavlink_send_msg(_tx_buf, len);
}

void mavlink_cmd_set_position(float north, float east, float down)
{
    uint16_t type_mask = 0x0FF8;
    mavlink_msg_set_position_target_local_ned_pack(
        2, 195, &_msg,
        HAL_GetTick(),
        1, 1,
        MAV_FRAME_LOCAL_NED,
        type_mask,
        north, east, down,
        0, 0, 0,
        0, 0, 0,
        0, 0);
    uint16_t len = mavlink_msg_to_send_buffer(_tx_buf, &_msg);
    mavlink_send_msg(_tx_buf, len);
}

void mavlink_cmd_set_depth(float depth_m)
{
    mavlink_cmd_set_position(0, 0, depth_m);
}

/* ==================== Motor Test ==================== */

void mavlink_cmd_motor_test(uint8_t channel, int16_t pct)
{
    /* ArduPilot DO_MOTOR_TEST: param6=2 (MOTOR_TEST_ORDER_BOARD) is REQUIRED */
    if (channel < 8) {
        if (pct < 0) pct = 0;  /* no reverse via motor test */
        if (pct > 100) pct = 100;

        mavlink_msg_command_long_pack(
            2, 195, &_msg,
            1, 1,
            MAV_CMD_DO_MOTOR_TEST,   /* 209 */
            0,
            (float)channel,   /* param1: motor number */
            0.0f,             /* param2: 0=percent */
            (float)pct,       /* param3: percent value */
            3.0f,             /* param4: timeout (s) */
            1.0f,             /* param5: test 1 motor */
            2.0f,             /* param6: MOTOR_TEST_ORDER_BOARD (!) */
            0.0f);            /* param7: reserved */
        uint16_t len = mavlink_msg_to_send_buffer(_tx_buf, &_msg);
        mavlink_send_msg(_tx_buf, len);
    }
}

void mavlink_cmd_stop_all(void)
{
    /* Send DO_MOTOR_TEST with 0% and 0s timeout to cancel immediately */
    uint8_t i;
    for (i = 0; i < 8; i++) {
        mavlink_msg_command_long_pack(
            2, 195, &_msg,
            1, 1,
            MAV_CMD_DO_MOTOR_TEST,
            0,
            (float)(i+1), /* motor */
            0.0f,         /* percent mode */
            0.0f,         /* 0% = stop */
            0.0f,         /* timeout 0 = immediate */
            1.0f,
            2.0f,         /* order=board */
            0.0f);
        uint16_t len = mavlink_msg_to_send_buffer(_tx_buf, &_msg);
        mavlink_send_msg(_tx_buf, len);
    }
}
