# 🐟 Pixhawk V6X 水下 ROV 备忘录

> 自制ROV | 8推进器全矢量45度 | ArduSub自定义固件
> 舱体尺寸: 300x100x100mm

---

## USB调试报警？正常现象！

| QGC报警 | 原因 | 解决办法（在QGC设参数） |
|---------|------|----------------------|
| Battery 1 unhealthy | 没接电池 | BATT_MONITOR = 0 |
| Lost manual control | 没接遥控器 | ARMING_SKIPCHK = 0 |
| PreArm:xxx | 各种检查 | 上面两个设完基本全消 |

注意参数名：ArduSub里是BATT_MONITOR不是BAT1！ARMING_SKIPCHK不是_CHECK！

---

## 必设参数（QGC搜索设置）

FRAME_CONFIG = 7  （启用自定义电机矩阵）
BATT_MONITOR = 0  （关电池检测）
ARMING_SKIPCHK = 0（关PreArm检查）
GPS_TYPE = 0      （关GPS）

---

## 接线对照表（MAIN口到推进器）

MAIN 1 -> M1  前-左-上  ( 1, 1, 1)
MAIN 2 -> M2  前-右-上  ( 1,-1, 1)
MAIN 3 -> M3  后-左-上  (-1, 1, 1)
MAIN 4 -> M4  后-右-上  (-1,-1, 1)
MAIN 5 -> M5  前-左-下  ( 1, 1,-1)
MAIN 6 -> M6  前-右-下  ( 1,-1,-1)
MAIN 7 -> M7  后-左-下  (-1, 1,-1)
MAIN 8 -> M8  后-右-下  (-1,-1,-1)

SERVO1_FUNCTION=33 到 SERVO8_FUNCTION=40

---

## 电机矩阵系数（已编译入固件）

add_motor_raw_6dof(MOT_1,  0.5,  0.5, -1.0, -0.577, -0.577, -0.577, 1);
add_motor_raw_6dof(MOT_2, -0.5,  0.5,  1.0, -0.577,  0.577, -0.577, 2);
add_motor_raw_6dof(MOT_3,  0.5, -0.5,  1.0, -0.577, -0.577,  0.577, 3);
add_motor_raw_6dof(MOT_4, -0.5, -0.5, -1.0, -0.577,  0.577,  0.577, 4);
add_motor_raw_6dof(MOT_5, -0.5, -0.5, -1.0,  0.577, -0.577, -0.577, 5);
add_motor_raw_6dof(MOT_6,  0.5, -0.5,  1.0,  0.577,  0.577, -0.577, 6);
add_motor_raw_6dof(MOT_7, -0.5,  0.5,  1.0,  0.577, -0.577,  0.577, 7);
add_motor_raw_6dof(MOT_8,  0.5,  0.5, -1.0,  0.577,  0.577,  0.577, 8);

记忆口诀：上面绕Yaw转，下面绕Yaw反；对角Roll/Pitch对称

---

## 编译自定义固件（WSL Ubuntu）

cd ~/ardupilot
python3 ./waf configure --board=Pixhawk6X  （只需一次）
python3 ./waf sub                         （每次改完代码后运行）

输出: build/Pixhawk6X/bin/ardusub.abin

修改电机矩阵：
1. 编辑 libraries/AP_Motors/AP_Motors6DOF.cpp
2. 找到 SUB_FRAME_CUSTOM 分支
3. 改那8行 add_motor_raw_6dof 的参数
4. 重新编译: python3 ./waf sub
5. 刷入飞控

---

## 项目文件（Windows桌面）

ardusub_custom.apj  - 已编译好的自定义固件（可用）
custom_ardusub.patch - 源码改动的git diff
ardusub.apj         - 原始未改的固件备份

---

## 下一步

1. 已完成：编译固件
2. 已完成：刷入飞控
3. 进行中：设参数（FRAME_CONFIG=7等）
4. 未开始：接线
5. 未开始：测试电机转向
6. 未开始：调PID
7. 未开始：下水测试
