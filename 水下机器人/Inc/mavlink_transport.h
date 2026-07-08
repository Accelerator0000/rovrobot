#ifndef MAVLINK_TRANSPORT_H
#define MAVLINK_TRANSPORT_H

#include "stm32g4xx_hal.h"
#include <stdint.h>

void mavlink_transport_init(void);

/* Send one byte (blocking, for debug/low-traffic) */
void mavlink_send_byte(uint8_t byte);

/* Send a MAVLink message via USART1 DMA */
int  mavlink_send_msg(const uint8_t *buf, uint16_t len);

/* Read one byte from the parse ring buffer; returns 1 if available */
int  mavlink_read_byte(uint8_t *byte);

/* Number of bytes available for raw forwarding to PC */
uint16_t mavlink_forward_available(void);

/* Read one byte from the forward ring buffer for PC */
int  mavlink_forward_read(uint8_t *byte);

#endif
