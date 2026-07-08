# 水下机器人 G4 ↔ 飞控通信桥接

## 项目概述
STM32G431 作为桥接 MCU：
- **USART1(PA9/PA10)** ↔ V6X 飞控（MAVLink 协议）
- **W5500(SPI1)** ↔ PC（TCP 透传 + WebSocket 网页监控）

## 引脚映射
| 功能 | 引脚 | 说明 |
|------|------|------|
| W5500 CS | PA4 | SPI 片选 |
| W5500 SCK | PA5 | SPI 时钟 |
| W5500 MISO | PA6 | SPI 主机输入 |
| W5500 MOSI | PA7 | SPI 主机输出 |
| W5500 RST | PB0 | 复位 |
| USART1 TX | PA9 | 飞控串口发送 |
| USART1 RX | PA10 | 飞控串口接收 |
| Debug LED | PB11 | 收到数据时电平翻转 |

## IPv4 配置（静态）
`
STM32（W5500）: 192.168.1.55
PC:             192.168.1.100
网关:           192.168.1.1
TCP 端口:       8888
`

## 飞控参数设置（V6X/ArduSub）

### 必须设置的参数
| 参数 | 值 | 说明 |
|------|----|------|
| SERIAL4_BAUD | 115200 | 与 G4 USART1 的波特率一致 |
| SERIAL4_PROTOCOL | 2 | MAVLink 2 协议（与代码一致）|

> 如果飞控 SERIAL4_PROTOCOL 仍为 1（MAVLink1），请改为 **2**（MAVLink2）

### 可选参数
| 参数 | 值 | 说明 |
|------|----|------|
| BRD_SAFETYENABLE | 0 | 关闭安全开关 |
| ARMING_CHECK | 0 | 关闭解锁检查（仅调试用，注意安全）|

## 电机控制原理
- G4 通过 **MAV_CMD_DO_SET_SERVO** (ID=183) 直接设置飞控的 PWM 输出
- 网页滑杆值 -100~100 映射到 PWM 1100~1900us（1500us = 停止）
- 对应飞控的 M1~M8（Servo 1~8）

## 命令格式（网页端发送）
- CMD:ARM — 解锁
- CMD:DISARM — 解锁
- CMD:MOTOR:1:30 — M1 电机正转 30%（PWM = 1620us）
- CMD:STOP — 停止所有电机（PWM = 1500us）
- CMD:DEPTH:1.5 — 设定深度 1.5m

## 启动流程
1. 给 G4 和飞控上电
2. 等待几秒飞控启动
3. 运行 PC 端服务器 start.bat 或 start.ps1
4. 打开浏览器访问 http://localhost:8080

## 注意事项
- 确保 PC 的 IPv4 地址设置为 **192.168.1.100**（手动配置）
- G4 使用 **ARMCC V5** 编译器，已添加 #pragma anon_unions 和 #pragma diag_suppress 66
- W5500 黄色指示灯闪烁表示正在尝试 TCP 连接