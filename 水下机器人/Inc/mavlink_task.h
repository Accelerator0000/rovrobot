#ifndef MAVLINK_TASK_H
#define MAVLINK_TASK_H

#include <stdint.h>

/* V6X flight controller state */
typedef struct {
    uint8_t  online;           /* 1 = connected */
    uint32_t last_hb_ms;       /* last heartbeat timestamp (ms) */
    uint8_t  system_status;    /* MAV_STATE_* */
    uint8_t  base_mode;
    uint32_t custom_mode;
    float    roll, pitch, yaw;       /* attitude (degrees) */
    float    vx, vy, vz;              /* velocity (m/s) from V6X */
    int32_t  lat, lon;              /* GPS (deg*1e7) */
    int32_t  alt, relative_alt;     /* altitude (mm) */
} v6x_state_t;

extern v6x_state_t v6x;

void mavlink_task_init(void);
void mavlink_task_run(void);

/* Command helpers (sent to V6X) */
void mavlink_cmd_arm(void);
void mavlink_cmd_disarm(void);
void mavlink_cmd_set_mode(uint32_t custom_mode);
void mavlink_cmd_manual_control(int16_t x, int16_t y, int16_t z, int16_t r);
void mavlink_cmd_set_position(float north, float east, float down);
void mavlink_cmd_set_depth(float depth_m);
void mavlink_cmd_motor_test(uint8_t channel, int16_t pct);
void mavlink_cmd_stop_all(void);

#endif
