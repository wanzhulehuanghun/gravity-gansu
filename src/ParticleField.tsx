import { useCallback, useEffect, useRef, useState } from "react";

type Shape = "星云" | "丝路" | "月牙泉" | "星体" | "波场" | "花序" | "爱心";
type ForceMode = "attract" | "repel";
type GestureStatus = "off" | "loading" | "ready" | "error";
type GesturePose = "none" | "track" | "open" | "fist" | "pinch" | "victory";
type Landmark = { x: number; y: number; z: number };
type HandControl = { x: number; y: number; pose: GesturePose };

type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  tx: number;
  ty: number;
  size: number;
  alpha: number;
  phase: number;
  color: number;
};

type Blast = { x: number; y: number; life: number; power?: number; color?: string };

const shapes: Shape[] = ["星云", "丝路", "月牙泉", "星体", "波场", "花序", "爱心"];
const handConnections = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20], [17, 0],
];

export function ParticleField() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const gestureCanvasRef = useRef<HTMLCanvasElement>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const handLandmarkerRef = useRef<{ close: () => void } | null>(null);
  const gestureLoopRef = useRef<number | null>(null);
  const gestureLabelRef = useRef("等待启用");
  const lastSwipeRef = useRef(0);
  const handHistoryRef = useRef<Array<{ x: number; time: number }>>([]);
  const lastPinchRef = useRef([false, false]);
  const comboRef = useRef({ heart: false, doubleFist: false, victoryAt: 0, palmDistance: 1 });
  const gestureRef = useRef({
    active: false,
    hands: [] as HandControl[],
    pinchPulse: 0,
    supernovaPulse: 0,
    heartPulse: 0,
    vortex: false,
    bridge: false,
    fieldScale: 1,
  });
  const shapeRef = useRef<Shape>("星云");
  const modeRef = useRef<ForceMode>("attract");
  const densityRef = useRef(115);
  const pausedRef = useRef(false);
  const randomSeedRef = useRef(1);
  const [shape, setShape] = useState<Shape>("星云");
  const [mode, setMode] = useState<ForceMode>("attract");
  const [density, setDensity] = useState(115);
  const [paused, setPaused] = useState(false);
  const [particleCount, setParticleCount] = useState(0);
  const [fps, setFps] = useState(120);
  const [pointer, setPointer] = useState({ x: -100, y: -100, active: false });
  const [gestureStatus, setGestureStatus] = useState<GestureStatus>("off");
  const [gestureLabel, setGestureLabel] = useState("等待启用");
  const [gestureError, setGestureError] = useState("");

  const selectShape = useCallback((next: Shape) => {
    shapeRef.current = next;
    setShape(next);
  }, []);

  const selectMode = useCallback((next: ForceMode) => {
    modeRef.current = next;
    setMode(next);
  }, []);

  const randomize = useCallback(() => {
    randomSeedRef.current += 1;
    selectShape(shapes[Math.floor(Math.random() * shapes.length)]);
  }, [selectShape]);

  const stopGesture = useCallback(() => {
    if (gestureLoopRef.current !== null) cancelAnimationFrame(gestureLoopRef.current);
    gestureLoopRef.current = null;
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    cameraStreamRef.current = null;
    handLandmarkerRef.current?.close();
    handLandmarkerRef.current = null;
    gestureRef.current.active = false;
    gestureRef.current.hands = [];
    gestureRef.current.vortex = false;
    gestureRef.current.bridge = false;
    gestureRef.current.fieldScale = 1;
    handHistoryRef.current = [];
    lastPinchRef.current = [false, false];
    comboRef.current = { heart: false, doubleFist: false, victoryAt: 0, palmDistance: 1 };
    setGestureStatus("off");
    setGestureLabel("等待启用");
    gestureLabelRef.current = "等待启用";
  }, []);

  const startGesture = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setGestureStatus("error");
      setGestureError("当前浏览器不支持摄像头访问");
      return;
    }

    setGestureStatus("loading");
    setGestureError("");
    setGestureLabel("正在加载视觉模型");
    gestureLabelRef.current = "正在加载视觉模型";

    try {
      const [{ FilesetResolver, HandLandmarker }, stream] = await Promise.all([
        import("@mediapipe/tasks-vision"),
        navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        }),
      ]);
      cameraStreamRef.current = stream;

      const video = videoRef.current;
      if (!video) throw new Error("视频画布尚未就绪");
      video.srcObject = stream;
      await video.play();

      const wasmPath = new URL("mediapipe/wasm", document.baseURI).href.replace(/\/$/, "");
      const modelPath = new URL("models/hand_landmarker.task", document.baseURI).href;
      const vision = await FilesetResolver.forVisionTasks(wasmPath);
      const handLandmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: modelPath },
        runningMode: "VIDEO",
        numHands: 2,
        minHandDetectionConfidence: .55,
        minHandPresenceConfidence: .5,
        minTrackingConfidence: .5,
      });
      handLandmarkerRef.current = handLandmarker;
      setGestureStatus("ready");
      setGestureLabel("请将手掌放入画面");
      gestureLabelRef.current = "请将手掌放入画面";

      let lastVideoTime = -1;
      let lastDetectionTime = 0;
      const distance = (a: Landmark, b: Landmark) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
      const updateLabel = (label: string) => {
        if (gestureLabelRef.current === label) return;
        gestureLabelRef.current = label;
        setGestureLabel(label);
      };
      const drawHands = (allLandmarks?: Landmark[][]) => {
        const overlay = gestureCanvasRef.current;
        if (!overlay) return;
        const overlayContext = overlay.getContext("2d");
        if (!overlayContext) return;
        overlayContext.clearRect(0, 0, overlay.width, overlay.height);
        if (!allLandmarks?.length) return;
        allLandmarks.forEach((landmarks, handIndex) => {
          const accent = handIndex === 0 ? "75,190,205" : "226,174,92";
          overlayContext.lineWidth = 2;
          overlayContext.strokeStyle = `rgba(${accent},.72)`;
          handConnections.forEach(([start, end]) => {
            overlayContext.beginPath();
            overlayContext.moveTo((1 - landmarks[start].x) * overlay.width, landmarks[start].y * overlay.height);
            overlayContext.lineTo((1 - landmarks[end].x) * overlay.width, landmarks[end].y * overlay.height);
            overlayContext.stroke();
          });
          landmarks.forEach((point, index) => {
            overlayContext.beginPath();
            overlayContext.fillStyle = index === 4 || index === 8 ? "#d64e4a" : `rgb(${accent})`;
            overlayContext.arc((1 - point.x) * overlay.width, point.y * overlay.height, index === 4 || index === 8 ? 4.2 : 2.3, 0, Math.PI * 2);
            overlayContext.fill();
          });
        });
      };

      const trackHands = () => {
        const now = performance.now();
        if (video.readyState >= 2 && video.currentTime !== lastVideoTime && now - lastDetectionTime > 46) {
          const result = handLandmarker.detectForVideo(video, now);
          lastVideoTime = video.currentTime;
          lastDetectionTime = now;
          const detectedHands = (result.landmarks?.slice(0, 2) || []) as Landmark[][];
          drawHands(detectedHands);

          if (detectedHands.length) {
            const handState = gestureRef.current;
            const previousHands = handState.hands;
            const poses: GesturePose[] = [];
            const pinches: boolean[] = [];
            const controls = detectedHands.map((landmarks, index) => {
              const palm = landmarks[9];
              const screenX = (1 - palm.x) * window.innerWidth;
              const screenY = palm.y * window.innerHeight;
              const previous = previousHands[index];
              const fingers = [[8, 6], [12, 10], [16, 14], [20, 18]].map(([tip, joint]) =>
                distance(landmarks[tip], landmarks[0]) > distance(landmarks[joint], landmarks[0]) * 1.16
              );
              const extendedFingers = fingers.filter(Boolean).length;
              const palmWidth = distance(landmarks[5], landmarks[17]);
              const pinching = distance(landmarks[4], landmarks[8]) < palmWidth * .34;
              const victory = fingers[0] && fingers[1] && !fingers[2] && !fingers[3];
              const pose: GesturePose = pinching ? "pinch" : victory ? "victory" : extendedFingers >= 3 ? "open" : extendedFingers <= 1 ? "fist" : "track";
              poses.push(pose);
              pinches.push(pinching);
              if (pinching && !lastPinchRef.current[index]) handState.pinchPulse += 1;
              return {
                x: previous ? previous.x + (screenX - previous.x) * .42 : screenX,
                y: previous ? previous.y + (screenY - previous.y) * .42 : screenY,
                pose,
              };
            });
            handState.hands = controls;
            handState.active = true;
            lastPinchRef.current = [pinches[0] || false, pinches[1] || false];

            const twoHands = detectedHands.length === 2;
            const palmScale = twoHands
              ? (distance(detectedHands[0][5], detectedHands[0][17]) + distance(detectedHands[1][5], detectedHands[1][17])) / 2
              : .15;
            const palmDistance = twoHands ? distance(detectedHands[0][9], detectedHands[1][9]) : 1;
            const heartGesture = twoHands
              && distance(detectedHands[0][4], detectedHands[1][4]) < palmScale * .72
              && distance(detectedHands[0][8], detectedHands[1][8]) < palmScale * .88
              && palmDistance < palmScale * 3.4;
            const doubleOpen = twoHands && poses.every((pose) => pose === "open");
            const doubleFist = twoHands && poses.every((pose) => pose === "fist");
            const doublePinch = twoHands && poses.every((pose) => pose === "pinch");
            const clap = twoHands && !heartGesture && palmDistance < palmScale * 1.15 && comboRef.current.palmDistance > palmScale * 2.1;

            handState.bridge = doubleOpen || heartGesture;
            handState.vortex = doublePinch;
            handState.fieldScale = doubleOpen ? Math.max(.82, Math.min(1.62, palmDistance / Math.max(palmScale * 2.25, .01))) : 1;

            if (heartGesture) {
              if (!comboRef.current.heart) {
                handState.heartPulse += 1;
                selectShape("爱心");
              }
              if (modeRef.current !== "attract") selectMode("attract");
              updateLabel("双手爱心 · 敦煌心流");
            } else if (doublePinch) {
              updateLabel("双手捏合 · 虫洞旋涡");
            } else if (doubleFist) {
              if (!comboRef.current.doubleFist) handState.supernovaPulse += 1;
              updateLabel("双拳 · 超新星爆发");
            } else if (clap) {
              handState.supernovaPulse += 1;
              updateLabel("合掌 · 冲击波");
            } else if (doubleOpen) {
              if (modeRef.current !== "attract") selectMode("attract");
              updateLabel("双掌拉伸 · 扩张粒子宇宙");
            } else if (detectedHands.length === 1) {
              const pose = poses[0];
              const mirroredX = 1 - detectedHands[0][9].x;
              if (pose === "open") {
                if (modeRef.current !== "attract") selectMode("attract");
                updateLabel("张开手掌 · 吸引粒子");
              } else if (pose === "fist") {
                if (modeRef.current !== "repel") selectMode("repel");
                updateLabel("握拳 · 推开粒子");
              } else if (pose === "pinch") {
                updateLabel("捏合 · 释放脉冲");
              } else if (pose === "victory") {
                updateLabel("比出 V · 切换形态");
                if (now - comboRef.current.victoryAt > 1300) {
                  const current = shapes.indexOf(shapeRef.current);
                  selectShape(shapes[(current + 1) % shapes.length]);
                  comboRef.current.victoryAt = now;
                }
              } else {
                updateLabel("移动手掌 · 操控力场");
              }

              handHistoryRef.current.push({ x: mirroredX, time: now });
              handHistoryRef.current = handHistoryRef.current.filter((item) => now - item.time < 360);
              const first = handHistoryRef.current[0];
              if (pose === "open" && first && now - lastSwipeRef.current > 900) {
                const movement = mirroredX - first.x;
                if (Math.abs(movement) > .21) {
                  const current = shapes.indexOf(shapeRef.current);
                  const direction = movement > 0 ? 1 : shapes.length - 1;
                  selectShape(shapes[(current + direction) % shapes.length]);
                  lastSwipeRef.current = now;
                  handHistoryRef.current = [];
                  updateLabel(movement > 0 ? "右挥 · 下一形态" : "左挥 · 上一形态");
                }
              }
            } else {
              updateLabel("双手在线 · 组合手势待命");
            }

            comboRef.current.heart = heartGesture;
            comboRef.current.doubleFist = doubleFist;
            comboRef.current.palmDistance = palmDistance;
          } else {
            gestureRef.current.active = false;
            gestureRef.current.hands = [];
            gestureRef.current.vortex = false;
            gestureRef.current.bridge = false;
            gestureRef.current.fieldScale = 1;
            lastPinchRef.current = [false, false];
            handHistoryRef.current = [];
            updateLabel("未检测到手掌");
          }
        }
        gestureLoopRef.current = requestAnimationFrame(trackHands);
      };
      trackHands();
    } catch (error) {
      cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
      cameraStreamRef.current = null;
      handLandmarkerRef.current?.close();
      handLandmarkerRef.current = null;
      gestureRef.current.active = false;
      setGestureStatus("error");
      const message = error instanceof DOMException && error.name === "NotAllowedError"
        ? "摄像头权限未开启"
        : "手势引擎启动失败，请重试";
      setGestureError(message);
      setGestureLabel(message);
      gestureLabelRef.current = message;
    }
  }, [selectMode, selectShape]);

  useEffect(() => () => {
    if (gestureLoopRef.current !== null) cancelAnimationFrame(gestureLoopRef.current);
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    handLandmarkerRef.current?.close();
  }, []);

  useEffect(() => {
    densityRef.current = density;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let particles: Particle[] = [];
    let blasts: Blast[] = [];
    let animationFrame = 0;
    let lastTime = performance.now();
    let frameSamples = 0;
    let frameTotal = 0;
    let lastGesturePulse = 0;
    let lastSupernovaPulse = 0;
    const mouse = { x: width * .62, y: height * .5, active: false, down: false };

    const pointFor = (index: number, total: number, activeShape: Shape) => {
      const cx = width * .52;
      const cy = height * .5;
      const scale = Math.min(width, height);
      const t = index / Math.max(total - 1, 1);
      const jitter = ((index * 73 + randomSeedRef.current * 41) % 97) / 97 - .5;

      if (activeShape !== "爱心" && index % 7 === 0) {
        return {
          x: (((index * 47 + randomSeedRef.current * 19) % 997) / 997) * width,
          y: (((index * 83 + randomSeedRef.current * 31) % 991) / 991) * height,
        };
      }

      if (activeShape === "爱心") {
        const seeded = (salt: number) => {
          const value = Math.sin((index + 1) * (salt + 17) + randomSeedRef.current * 91.7) * 43758.5453;
          return value - Math.floor(value);
        };
        for (let attempt = 0; attempt < 14; attempt += 1) {
          const nx = seeded(attempt * 2 + 1) * 2.7 - 1.35;
          const ny = seeded(attempt * 2 + 2) * 2.55 - 1.22;
          const equation = Math.pow(nx * nx + ny * ny - 1, 3) - nx * nx * Math.pow(ny, 3);
          if (equation <= 0) return { x: cx + nx * scale * .31, y: cy - ny * scale * .31 };
        }
        return { x: cx, y: cy };
      }

      if (activeShape === "丝路") {
        const lane = index % 13;
        const progress = ((index * 29) % total) / Math.max(total - 1, 1);
        const ribbon = Math.sin(progress * Math.PI * 3.2 + lane * .37) * height * .19;
        const desertWind = Math.sin(progress * Math.PI * 11 + lane) * 14;
        return {
          x: width * .025 + progress * width * .95,
          y: height * .5 + ribbon + desertWind + (lane - 6) * 5.5,
        };
      }

      if (activeShape === "月牙泉") {
        const seeded = (salt: number) => {
          const value = Math.sin((index + 3) * (salt + 23) + randomSeedRef.current * 57.3) * 31627.141;
          return value - Math.floor(value);
        };
        for (let attempt = 0; attempt < 16; attempt += 1) {
          const nx = seeded(attempt * 2 + 1) * 2.4 - 1.2;
          const ny = seeded(attempt * 2 + 2) * 2.3 - 1.15;
          const insideOuter = nx * nx + ny * ny <= 1;
          const outsideInner = Math.pow(nx - .42, 2) + ny * ny >= .73 * .73;
          if (insideOuter && outsideInner) return { x: cx + nx * scale * .39, y: cy + ny * scale * .37 };
        }
        return { x: cx - scale * .22, y: cy };
      }

      if (activeShape === "星体") {
        const yNorm = 1 - 2 * (index + .5) / total;
        const radius = Math.sqrt(Math.max(0, 1 - yNorm * yNorm));
        const theta = Math.PI * (3 - Math.sqrt(5)) * index;
        return { x: cx + Math.cos(theta) * radius * width * .43, y: cy + yNorm * height * .42 };
      }
      if (activeShape === "波场") {
        const columns = Math.max(20, Math.floor(Math.sqrt(total * 1.8)));
        const row = Math.floor(index / columns);
        const col = index % columns;
        const rows = Math.ceil(total / columns);
        return {
          x: width * .03 + (col / Math.max(columns - 1, 1)) * width * .94,
          y: height * .08 + (row / Math.max(rows - 1, 1)) * height * .84 + Math.sin(col * .42 + row * .32) * 22,
        };
      }
      if (activeShape === "花序") {
        const angle = index * 2.399963 + randomSeedRef.current * .2;
        const radius = Math.sqrt(t);
        return { x: cx + Math.cos(angle) * radius * width * .44, y: cy + Math.sin(angle) * radius * height * .43 };
      }

      const arms = 5;
      const arm = index % arms;
      const radius = Math.pow(t, .62);
      const angle = arm * Math.PI * 2 / arms + radius * 11 + jitter * .55;
      return {
        x: cx + Math.cos(angle) * radius * width * .49 * (1 + jitter * .13),
        y: cy + Math.sin(angle) * radius * height * .48 * (1 + jitter * .16),
      };
    };

    const createParticles = () => {
      const base = width < 560 ? 760 : width < 1000 ? 1320 : 1900;
      const total = Math.max(560, Math.round(base * densityRef.current / 100));
      particles = Array.from({ length: total }, (_, index) => {
        const target = pointFor(index, total, shapeRef.current);
        return {
          x: Math.random() * width,
          y: Math.random() * height,
          vx: 0,
          vy: 0,
          tx: target.x,
          ty: target.y,
          size: .45 + Math.random() * 1.75,
          alpha: .32 + Math.random() * .68,
          phase: Math.random() * Math.PI * 2,
          color: Math.random(),
        };
      });
      setParticleCount(total);
    };

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      createParticles();
    };

    const pointerMove = (event: PointerEvent) => {
      mouse.x = event.clientX;
      mouse.y = event.clientY;
      mouse.active = true;
      setPointer({ x: event.clientX, y: event.clientY, active: mouse.down });
    };
    const pointerDown = (event: PointerEvent) => {
      mouse.down = true;
      mouse.x = event.clientX;
      mouse.y = event.clientY;
      blasts.push({ x: event.clientX, y: event.clientY, life: 1 });
      setPointer({ x: event.clientX, y: event.clientY, active: true });
      canvas.setPointerCapture?.(event.pointerId);
    };
    const pointerUp = () => {
      mouse.down = false;
      setPointer((current) => ({ ...current, active: false }));
    };
    const pointerLeave = (event: PointerEvent) => {
      if (event.pointerType === "mouse") mouse.active = false;
    };
    const wheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) < 12) return;
      const current = shapes.indexOf(shapeRef.current);
      const next = (current + (event.deltaY > 0 ? 1 : shapes.length - 1)) % shapes.length;
      selectShape(shapes[next]);
    };

    const draw = (time: number) => {
      animationFrame = requestAnimationFrame(draw);
      if (pausedRef.current) return;
      const frameDuration = Math.max(time - lastTime, 1);
      const delta = Math.min(frameDuration / 16.67, 2);
      lastTime = time;
      frameTotal += 1000 / frameDuration;
      frameSamples += 1;
      if (frameSamples >= 60) {
        setFps(Math.round(frameTotal / frameSamples));
        frameSamples = 0;
        frameTotal = 0;
      }

      const gradient = context.createRadialGradient(width * .6, height * .46, 0, width * .6, height * .46, Math.max(width, height) * .78);
      gradient.addColorStop(0, "#07101e");
      gradient.addColorStop(.45, "#040812");
      gradient.addColorStop(1, "#020409");
      context.globalCompositeOperation = "source-over";
      context.fillStyle = gradient;
      context.fillRect(0, 0, width, height);

      const activeShape = shapeRef.current;
      const seconds = time * .001;
      const strength = modeRef.current === "attract" ? 1 : -1;
      const centerX = width * .52;
      const centerY = height * .5;
      const handState = gestureRef.current;
      const interactions: HandControl[] = handState.active
        ? handState.hands
        : mouse.active
          ? [{ x: mouse.x, y: mouse.y, pose: modeRef.current === "repel" ? "fist" : "open" }]
          : [];
      if (handState.active && handState.pinchPulse !== lastGesturePulse) {
        handState.hands.filter((hand) => hand.pose === "pinch").forEach((hand) => {
          blasts.push({ x: hand.x, y: hand.y, life: 1, power: 1.25, color: "226,174,92" });
        });
        lastGesturePulse = handState.pinchPulse;
      }
      if (handState.active && handState.supernovaPulse !== lastSupernovaPulse) {
        handState.hands.forEach((hand) => blasts.push({ x: hand.x, y: hand.y, life: 1, power: 2.5, color: "214,78,74" }));
        blasts.push({ x: centerX, y: centerY, life: 1, power: 3.4, color: "226,174,92" });
        lastSupernovaPulse = handState.supernovaPulse;
      }
      context.globalCompositeOperation = "lighter";

      particles.forEach((particle, index) => {
        const target = pointFor(index, particles.length, activeShape);
        let targetX = target.x;
        let targetY = target.y;
        const ambientParticle = activeShape !== "爱心" && index % 7 === 0;
        if (activeShape === "星云" && !ambientParticle) {
          const dx = targetX - centerX;
          const dy = targetY - centerY;
          const rotation = seconds * .035;
          targetX = centerX + dx * Math.cos(rotation) - dy * Math.sin(rotation);
          targetY = centerY + dx * Math.sin(rotation) + dy * Math.cos(rotation);
        } else if (activeShape === "星体" && !ambientParticle) {
          const dx = targetX - centerX;
          targetX = centerX + dx * (.92 + Math.sin(seconds * .7 + particle.phase) * .08);
          targetY += Math.sin(seconds + particle.phase) * 2;
        } else if (activeShape === "波场" && !ambientParticle) {
          targetY += Math.sin(seconds * 1.2 + targetX * .012 + particle.phase * .1) * 24;
        } else if (activeShape === "丝路" && !ambientParticle) {
          targetX += Math.cos(seconds * .8 + particle.phase) * 13;
          targetY += Math.sin(seconds * 1.15 + targetX * .006 + particle.phase * .18) * 20;
        } else if (activeShape === "月牙泉" && !ambientParticle) {
          targetY += Math.sin(seconds * 1.8 + particle.phase) * 3.5;
        } else if (!ambientParticle) {
          const breath = 1 + Math.sin(seconds * .8) * .045;
          targetX = centerX + (targetX - centerX) * breath;
          targetY = centerY + (targetY - centerY) * breath;
        }
        if (!ambientParticle && handState.active && handState.fieldScale !== 1) {
          targetX = centerX + (targetX - centerX) * handState.fieldScale;
          targetY = centerY + (targetY - centerY) * handState.fieldScale;
        }
        particle.tx = targetX;
        particle.ty = targetY;
        particle.vx += (targetX - particle.x) * .006 * delta;
        particle.vy += (targetY - particle.y) * .006 * delta;

        interactions.forEach((interaction) => {
          const dx = interaction.x - particle.x;
          const dy = interaction.y - particle.y;
          const distanceSquared = dx * dx + dy * dy;
          const reach = interaction.pose === "fist" ? 285 : interaction.pose === "pinch" ? 225 : 250;
          if (distanceSquared < reach * reach && distanceSquared > 8) {
            const distance = Math.sqrt(distanceSquared);
            const localStrength = interaction.pose === "fist" ? -1 : interaction.pose === "open" ? 1 : strength;
            const intensity = interaction.pose === "fist" ? .78 : interaction.pose === "pinch" ? .54 : .46;
            const force = (1 - distance / reach) * intensity * localStrength;
            particle.vx += dx / distance * force * delta;
            particle.vy += dy / distance * force * delta;
          }
        });

        if (handState.vortex && handState.hands.length === 2) {
          const vortexX = (handState.hands[0].x + handState.hands[1].x) / 2;
          const vortexY = (handState.hands[0].y + handState.hands[1].y) / 2;
          const dx = vortexX - particle.x;
          const dy = vortexY - particle.y;
          const distance = Math.sqrt(dx * dx + dy * dy) || 1;
          if (distance < 360) {
            const pull = (1 - distance / 360) * .22;
            particle.vx += (dx / distance * pull - dy / distance * .48) * delta;
            particle.vy += (dy / distance * pull + dx / distance * .48) * delta;
          }
        }

        blasts.forEach((blast) => {
          const dx = particle.x - blast.x;
          const dy = particle.y - blast.y;
          const distance = Math.sqrt(dx * dx + dy * dy) || 1;
          const ring = (1 - blast.life) * (300 + ((blast.power || 1) - 1) * 140);
          if (Math.abs(distance - ring) < 52) {
            const force = blast.life * 2.6 * (blast.power || 1);
            particle.vx += dx / distance * force;
            particle.vy += dy / distance * force;
          }
        });

        particle.vx *= .91;
        particle.vy *= .91;
        particle.x += particle.vx * delta;
        particle.y += particle.vy * delta;

        const twinkle = .65 + Math.sin(seconds * 2 + particle.phase) * .35;
        const radius = particle.size * (1 + Math.min(Math.abs(particle.vx) + Math.abs(particle.vy), 3) * .08);
        const color = activeShape === "爱心"
          ? particle.color > .78 ? "214,78,74" : particle.color > .18 ? "224,168,90" : "255,230,190"
          : activeShape === "丝路"
            ? particle.color > .72 ? "205,76,59" : particle.color > .16 ? "226,174,92" : "82,190,205"
            : activeShape === "月牙泉"
              ? particle.color > .76 ? "226,174,92" : particle.color > .2 ? "75,190,205" : "235,221,176"
              : particle.color > .83 ? "204,104,75" : particle.color > .15 ? "75,190,205" : "238,216,174";
        context.beginPath();
        context.fillStyle = `rgba(${color},${particle.alpha * twinkle})`;
        context.arc(particle.x, particle.y, radius, 0, Math.PI * 2);
        context.fill();

        if (interactions.length && index % 3 === 0) {
          interactions.forEach((interaction, interactionIndex) => {
            const dx = interaction.x - particle.x;
            const dy = interaction.y - particle.y;
            const distance = Math.sqrt(dx * dx + dy * dy);
            if (distance < 92) {
              context.beginPath();
              context.strokeStyle = interactionIndex === 0
                ? `rgba(75,190,205,${(1 - distance / 92) * .2})`
                : `rgba(226,174,92,${(1 - distance / 92) * .2})`;
              context.lineWidth = .5;
              context.moveTo(particle.x, particle.y);
              context.lineTo(interaction.x, interaction.y);
              context.stroke();
            }
          });
        }
      });

      if (handState.active) {
        handState.hands.forEach((hand, handIndex) => {
          const handColor = hand.pose === "pinch" ? "226,174,92" : hand.pose === "fist" ? "214,78,74" : handIndex === 0 ? "75,190,205" : "226,174,92";
          const handRadius = hand.pose === "pinch" ? 28 : hand.pose === "fist" ? 72 : 50;
          const halo = context.createRadialGradient(hand.x, hand.y, 0, hand.x, hand.y, handRadius * 2.2);
          halo.addColorStop(0, `rgba(${handColor},.14)`);
          halo.addColorStop(1, `rgba(${handColor},0)`);
          context.fillStyle = halo;
          context.fillRect(hand.x - handRadius * 2.2, hand.y - handRadius * 2.2, handRadius * 4.4, handRadius * 4.4);
          context.beginPath();
          context.strokeStyle = `rgba(${handColor},.75)`;
          context.lineWidth = 1;
          context.setLineDash([3, 7]);
          context.arc(hand.x, hand.y, handRadius + Math.sin(seconds * 3 + handIndex) * 4, 0, Math.PI * 2);
          context.stroke();
          context.setLineDash([]);
          context.beginPath();
          context.fillStyle = `rgba(${handColor},.95)`;
          context.arc(hand.x, hand.y, 3, 0, Math.PI * 2);
          context.fill();
        });

        if (handState.hands.length === 2 && handState.bridge) {
          const [left, right] = handState.hands;
          const bridgeGradient = context.createLinearGradient(left.x, left.y, right.x, right.y);
          bridgeGradient.addColorStop(0, "rgba(75,190,205,.15)");
          bridgeGradient.addColorStop(.5, activeShape === "爱心" ? "rgba(214,78,74,.85)" : "rgba(238,216,174,.7)");
          bridgeGradient.addColorStop(1, "rgba(226,174,92,.15)");
          context.beginPath();
          context.strokeStyle = bridgeGradient;
          context.lineWidth = activeShape === "爱心" ? 2.4 : 1.2;
          context.moveTo(left.x, left.y);
          context.quadraticCurveTo((left.x + right.x) / 2, (left.y + right.y) / 2 - 32, right.x, right.y);
          context.stroke();
        }

        if (handState.vortex && handState.hands.length === 2) {
          const vortexX = (handState.hands[0].x + handState.hands[1].x) / 2;
          const vortexY = (handState.hands[0].y + handState.hands[1].y) / 2;
          for (let ring = 0; ring < 4; ring += 1) {
            context.beginPath();
            context.strokeStyle = `rgba(${ring % 2 ? "75,190,205" : "226,174,92"},${.5 - ring * .09})`;
            context.lineWidth = 1;
            context.ellipse(vortexX, vortexY, 30 + ring * 22 + Math.sin(seconds * 4 + ring) * 5, 12 + ring * 9, seconds * .8 + ring * .4, 0, Math.PI * 2);
            context.stroke();
          }
        }
      }

      if (activeShape === "爱心") {
        context.save();
        context.translate(centerX, centerY - 4);
        const heartScale = 1 + Math.sin(seconds * 2.2) * .06;
        context.scale(heartScale, heartScale);
        context.beginPath();
        context.moveTo(0, 16);
        context.bezierCurveTo(-32, -10, -52, 18, 0, 58);
        context.bezierCurveTo(52, 18, 32, -10, 0, 16);
        context.strokeStyle = "rgba(214,78,74,.76)";
        context.lineWidth = 1.4;
        context.shadowBlur = 22;
        context.shadowColor = "rgba(226,174,92,.78)";
        context.stroke();
        context.restore();
      }

      blasts = blasts.filter((blast) => {
        const power = blast.power || 1;
        const radius = (1 - blast.life) * (300 + (power - 1) * 140);
        context.beginPath();
        context.strokeStyle = `rgba(${blast.color || "226,174,92"},${blast.life * .32})`;
        context.lineWidth = Math.min(2.5, power);
        context.arc(blast.x, blast.y, radius, 0, Math.PI * 2);
        context.stroke();
        blast.life -= .026 * delta;
        return blast.life > 0;
      });
    };

    resize();
    window.addEventListener("resize", resize);
    canvas.addEventListener("pointermove", pointerMove);
    canvas.addEventListener("pointerdown", pointerDown);
    canvas.addEventListener("pointerup", pointerUp);
    canvas.addEventListener("pointercancel", pointerUp);
    canvas.addEventListener("pointerleave", pointerLeave);
    window.addEventListener("wheel", wheel, { passive: true });
    animationFrame = requestAnimationFrame(draw);
    if (reducedMotion) pausedRef.current = false;

    return () => {
      cancelAnimationFrame(animationFrame);
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("pointermove", pointerMove);
      canvas.removeEventListener("pointerdown", pointerDown);
      canvas.removeEventListener("pointerup", pointerUp);
      canvas.removeEventListener("pointercancel", pointerUp);
      canvas.removeEventListener("pointerleave", pointerLeave);
      window.removeEventListener("wheel", wheel);
    };
  }, [density, selectShape]);

  const togglePause = () => {
    const next = !paused;
    pausedRef.current = next;
    setPaused(next);
  };

  return (
    <main className="field-app">
      <canvas ref={canvasRef} className="particle-canvas" aria-label="可交互的生成式粒子场：移动指针改变粒子轨迹，点击产生冲击波" />
      <div className="gansu-atmosphere" aria-hidden="true"><span className="dunhuang-sun" /><span className="silk-line" /></div>
      <div className="noise" aria-hidden="true" />
      <div className={`cursor-halo ${pointer.active ? "active" : ""}`} style={{ left: pointer.x, top: pointer.y }} aria-hidden="true" />

      <header className="topbar">
        <div className="brand"><span className="gansu-seal" aria-hidden="true">甘</span><span>GRAVITY <em>/ GANSU FIELD 35°N</em></span></div>
        <div className="top-meta">
          <span>SILK ROAD PARTICLE SYSTEM</span>
          <span className="live">120HZ RENDER</span>
          <button className={`gesture-toggle ${gestureStatus}`} onClick={gestureStatus === "ready" ? stopGesture : startGesture} disabled={gestureStatus === "loading"}>
            <span aria-hidden="true">⌁</span>{gestureStatus === "ready" ? "双手在线" : gestureStatus === "loading" ? "校准中" : gestureStatus === "error" ? "重试手势" : "启用双手"}
          </button>
          <button className="pause-button" onClick={togglePause} aria-label={paused ? "继续动画" : "暂停动画"}>{paused ? "▶" : "Ⅱ"}</button>
        </div>
      </header>

      <aside className={`gesture-camera ${gestureStatus}`} aria-live="polite">
        <div className="camera-feed">
          <video ref={videoRef} muted playsInline aria-label="用于本地手势识别的摄像头画面" />
          <canvas ref={gestureCanvasRef} width="480" height="320" aria-hidden="true" />
          <div className="camera-scanline" aria-hidden="true" />
          {gestureStatus !== "ready" && <div className="camera-placeholder"><span>⌁</span><b>{gestureStatus === "loading" ? "正在校准" : gestureStatus === "error" ? "连接失败" : "GESTURE VISION"}</b></div>}
        </div>
        <div className="gesture-readout"><span><i />{gestureStatus === "ready" ? "DUAL-HAND TRACKING" : "VISION MODULE"}</span><b>{gestureLabel}</b><small>2 HANDS · LOCAL VISION · NO UPLOAD</small></div>
        {gestureError && <p>{gestureError}</p>}
        <div className="gesture-legend" aria-label="手势说明"><span>张掌<em>吸引</em></span><span>握拳<em>排斥</em></span><span>捏合<em>脉冲</em></span><span>双掌<em>拉伸</em></span><span>双拳<em>爆发</em></span><span>双捏<em>虫洞</em></span><span>爱心<em>敦煌心流</em></span><span>V 手势<em>变形</em></span></div>
      </aside>

      <section className="hero-copy" aria-labelledby="hero-title">
        <div className="kicker">GANSU / SILK ROAD / 35.4°N</div>
        <h1 id="hero-title">风起，<span>河西。</span></h1>
        <p>敦煌的矿物色、月牙泉的弧光与河西走廊的风，在双手之间汇成一片可以触摸的粒子宇宙。</p>
      </section>

      <aside className="telemetry" aria-label="粒子系统实时数据">
        <div className="telemetry-label"><span>FIELD TELEMETRY</span><b>● REC</b></div>
        <div className="wave-meter" aria-hidden="true">{Array.from({ length: 42 }, (_, index) => <i key={index} style={{ height: `${8 + ((index * 17) % 27)}px` }} />)}</div>
        <div className="telemetry-values"><span><small>PARTICLES</small>{particleCount.toLocaleString()}</span><span><small>REFRESH / TARGET</small>{fps} / 120</span><span><small>FORM</small>{shape}</span><span><small>FORCE</small>{mode === "attract" ? "吸引" : "排斥"}</span></div>
      </aside>

      <aside className="gansu-marker" aria-label="甘肃视觉主题">
        <span>103°49′E</span><b>甘肃 · 河西走廊</b><small>DUNHUANG MINERAL PALETTE<br />SAND / CINNABAR / AZURITE</small>
      </aside>

      <div className="mode-switch" aria-label="力场模式">
        <button className={mode === "attract" ? "active" : ""} onClick={() => selectMode("attract")}>01 / 吸引力场</button>
        <button className={mode === "repel" ? "active" : ""} onClick={() => selectMode("repel")}>02 / 排斥力场</button>
      </div>

      <div className="hint"><span className={gestureStatus === "ready" ? "hand-icon" : "mouse-icon"} aria-hidden="true" /><span>{gestureStatus === "ready" ? "单手控场 · 双手合成 · 爱心唤醒心流形态" : "移动以牵引 · 点击以释放 · 滚动以变形"}</span></div>

      <section className="control-dock" aria-label="粒子控制台">
        <div className="shapes" role="group" aria-label="粒子形态">
          {shapes.map((item, index) => <button key={item} className={`shape-button ${shape === item ? "active" : ""}`} onClick={() => selectShape(item)}>{String(index + 1).padStart(2, "0")} {item}</button>)}
        </div>
        <div className="slider-control">
          <label htmlFor="density"><span>粒子密度</span><b>{density}%</b></label>
          <input id="density" aria-label="粒子密度" type="range" min="70" max="150" value={density} style={{ "--value": `${((density - 70) / 80) * 100}%` } as React.CSSProperties} onChange={(event) => setDensity(Number(event.target.value))} />
        </div>
        <button className="randomize" onClick={randomize} aria-label="随机变换粒子形态">↻</button>
      </section>
    </main>
  );
}
