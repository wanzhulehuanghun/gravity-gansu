# Gravity Gansu · 甘肃引力场

一个铺满全屏的高浓度生成式粒子实验：以敦煌、丝绸之路、月牙泉和河西走廊为视觉线索，通过摄像头识别单手与双手手势，实时改变粒子形态和力场。

## 交互方式

- 张开手掌：吸引粒子
- 握拳：推开粒子
- 单手捏合：释放脉冲
- V 手势或左右挥手：切换粒子形态
- 双掌拉伸：扩张粒子宇宙
- 双手捏合：生成虫洞旋涡
- 双拳或合掌：触发超新星冲击
- 双手比心：汇聚为敦煌心流

鼠标与触屏也可以直接操控力场。渲染循环以 120Hz 为目标，实际帧率取决于屏幕刷新率、浏览器和设备性能。

## 本地运行

```bash
npm install
npm run dev
```

生产构建：

```bash
npm run build
npm run preview
```

摄像头能力需要在 `localhost` 或 HTTPS 环境下使用，并由访问者主动授权。

## 技术栈

React、TypeScript、Vite、Canvas 2D、MediaPipe Tasks Vision。

## 许可

[MIT](./LICENSE)
