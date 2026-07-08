"use strict";

// DOM
var stm32Status = document.getElementById("stm32-status");
var v6xStatus = document.getElementById("v6x-status");
var logCount = document.getElementById("log-count");
var dataList = document.getElementById("data-list");
var cmdInput = document.getElementById("cmd-input");
var cmdSend = document.getElementById("cmd-send");
var connInfo = document.getElementById("connection-info");
var quickBtns = document.querySelectorAll(".btn-quick");
var btnClear = document.getElementById("btn-clear");
var attitudeDisplay = document.getElementById("attitude-display");
var stlLoading = document.getElementById("stl-loading");

// AI chat
var apiKeyInput = document.getElementById("api-key-input");
var btnSetKey = document.getElementById("btn-set-key");
var modelSelect = document.getElementById("model-select");
var chatMessages = document.getElementById("chat-messages");
var chatInput = document.getElementById("chat-input");
var btnChatSend = document.getElementById("btn-chat-send");

// State
var logCache = [];
var MAX_LOG = 200;
var stm32Connected = false;
var v6xConnected = false;
var lastV6xData = 0;

// ===== Status Display =====
function setStm32Status(ok) {
  stm32Connected = ok;
  if (!stm32Status) return;
  stm32Status.className = "status-tag " + (ok ? "status-online" : "status-offline");
  stm32Status.textContent = ok ? "\u25cf STM32\u5df2\u8fde\u63a5" : "\u25cf \u7b49\u5f85STM32\u8fde\u63a5";
}

function updateSpeedDisplay(data) {
  var spd = Math.sqrt(data.vx*data.vx + data.vy*data.vy + data.vz*data.vz);
  var vxEl = document.getElementById("vx-val");
  var vyEl = document.getElementById("vy-val");
  var vzEl = document.getElementById("vz-val");
  var spdEl = document.getElementById("spd-val");
  if (vxEl) vxEl.textContent = data.vx.toFixed(2);
  if (vyEl) vyEl.textContent = data.vy.toFixed(2);
  if (vzEl) vzEl.textContent = data.vz.toFixed(2);
  if (spdEl) spdEl.textContent = spd.toFixed(2);
}

function setV6xStatus(ok) {
  v6xConnected = ok;
  if (!v6xStatus) return;
  v6xStatus.className = "status-tag " + (ok ? "status-online" : "status-offline");
  v6xStatus.textContent = ok ? "\u25cf \u98de\u63a7\u5df2\u8fde\u63a5" : "\u25cf \u7b49\u5f85\u98de\u63a7\u8fde\u63a5";
  if (!ok && attitudeDisplay) {
    attitudeDisplay.textContent = "\u23f3 \u7b49\u5f85\u98de\u63a7\u8fde\u63a5...";
    attitudeDisplay.className = "attitude-label attitude-waiting";
  }
}

// ===== Charts =====
var charts = {};
var MAX_POINTS = 120;
var chartColors = { roll: "#f97316", pitch: "#22c55e", yaw: "#3b82f6", alt: "#06b6d4", speed: "#a855f7", vx: "#e11d48", vy: "#f59e0b", vz: "#8b5cf6" };
var chartRanges = { roll: { min: -180, max: 180 }, pitch: { min: -90, max: 90 }, yaw: { min: 0, max: 360 }, alt: {}, speed: { min: -1, max: 1 }, vx: { min: -1, max: 1 }, vy: { min: -1, max: 1 }, vz: { min: -1, max: 1 } };

function initCharts() {
  var keys = ["roll", "pitch", "yaw", "vx", "vy", "vz", "alt", "speed"];
  for (var ki = 0; ki < keys.length; ki++) {
    var key = keys[ki];
    var canvas = document.getElementById("chart-" + key);
    if (!canvas) continue;
    var opts = {
      responsive: true, maintainAspectRatio: false,
      animation: { duration: 0 },
      scales: {
        x: { display: false },
        y: { beginAtZero: false, grid: { color: "rgba(255,255,255,0.05)" } }
      },
      plugins: { legend: { display: false }, tooltip: { enabled: true } },
      elements: { point: { radius: 0 }, line: { borderWidth: 2, tension: 0.3 } }
    };
    var range = chartRanges[key];
    if (range.min !== undefined) opts.scales.y.min = range.min;
    if (range.max !== undefined) opts.scales.y.max = range.max;
    charts[key] = new Chart(canvas, {
      type: "line",
      data: { labels: [], datasets: [{ data: [], borderColor: chartColors[key], backgroundColor: "transparent" }] },
      options: opts
    });
  }
}

function updateCharts(data) {
  var now = new Date();
  var label = now.toLocaleTimeString("zh-CN", { hour12: false }) + "." + String(now.getMilliseconds()).padStart(3, "0");
  var keys = ["roll", "pitch", "yaw", "vx", "vy", "vz", "alt", "speed"];
  data.speed = Math.sqrt(data.vx*data.vx + data.vy*data.vy + data.vz*data.vz);
  for (var ki = 0; ki < keys.length; ki++) {
    var key = keys[ki];
    var ch = charts[key];
    if (!ch) continue;
    ch.data.labels.push(label);
    ch.data.datasets[0].data.push(data[key]);
    if (ch.data.labels.length > MAX_POINTS) {
      ch.data.labels.shift();
      ch.data.datasets[0].data.shift();
    }
    ch.update("none");
  }
}

// ===== 3D =====
var scene, camera, renderer, modelPivot;
var modelLoaded = false;
var controls = null;  // OrbitControls

function init3D() {
  var container = document.getElementById("three-container");
  if (!container) return;

  scene = new THREE.Scene();
  var cw = Math.max(container.clientWidth, 100); var ch = Math.max(container.clientHeight, 200); camera = new THREE.PerspectiveCamera(40, cw / ch, 0.1, 1000);
  camera.position.set(2.5, 1.8, 3.5);
  camera.lookAt(0, 0, 0);

  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x0d1424, 1);
  var w3d = Math.max(container.clientWidth, 100); var h3d = Math.max(container.clientHeight, 200); renderer.setSize(w3d, h3d);
  container.appendChild(renderer.domElement);
  // OrbitControls: drag to rotate, scroll to zoom
  controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.rotateSpeed = 0.8;
  controls.zoomSpeed = 1.0;
  controls.minDistance = 0.5;
  controls.maxDistance = 10;
  controls.update();

  scene.add(new THREE.AmbientLight(0xffffff, 0.6));
  var dl1 = new THREE.DirectionalLight(0xffffff, 1.8);
  dl1.position.set(2, 3, 4); scene.add(dl1);
  var dl2 = new THREE.DirectionalLight(0xffffff, 0.6);
  dl2.position.set(-2, -1, -3); scene.add(dl2);
  scene.add(new THREE.GridHelper(3, 10, 0x8888aa, 0x666688));
  // AxesHelper added to modelPivot below after model loads

  modelPivot = new THREE.Group();
  scene.add(modelPivot);

  var modelPath = "models/rov.stl";
  // Loading timeout: show failure after 30s
  var loadTimer = setTimeout(function() {
    if (stlLoading) stlLoading.textContent = "鉂?3D妯″瀷鍔犺浇瓒呮椂 (30s)";
  }, 30000);
  var abortCtrl = new AbortController();
  fetch(modelPath, { signal: abortCtrl.signal })
    .then(function(res) {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.arrayBuffer();
    })
    .then(function(buf) {
      var geometry = new THREE.STLLoader().parse(buf);
      // Center geometry at origin so mesh sits at (0,0,0)
      // This ensures the rotation pivot (modelPivot origin) = geometry center.
      geometry.computeBoundingBox();
      var box = geometry.boundingBox;
      var cx = (box.max.x + box.min.x) / 2;
      var cy = (box.max.y + box.min.y) / 2;
      var cz = (box.max.z + box.min.z) / 2;
      geometry.translate(-cx, -cy, -cz);

      var maxDim = Math.max(box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z);
      var scale = 2.0 / maxDim;

      var material = new THREE.MeshPhongMaterial({
        color: 0xeeeeee, specular: 0x444444,
        shininess: 30, flatShading: false
      });
      var mesh = new THREE.Mesh(geometry, material);
      mesh.scale.set(scale, scale, scale);
      // Rotate so model front faces Y+ (yaw=0)
      mesh.rotation.y = -Math.PI / 2;
      modelPivot.add(mesh);
      modelLoaded = true;
      modelPivot.add(new THREE.AxesHelper(1.5));
      // Green arrow showing forward direction (-X / Red axis negative)
      var fwdArrow = new THREE.ArrowHelper(
        new THREE.Vector3(-1, 0, 0),  // direction: -X
        new THREE.Vector3(-0.8, 0, 0),// origin: slightly forward from center
        1.2,                           // length
        0x00ff00,                      // color: green
        0.3,                           // headLength
        0.15                           // headWidth
      );
      modelPivot.add(fwdArrow);

      if (stlLoading) stlLoading.style.display = "none";
    })
    .catch(function(err) {
      console.error("STL error:", err);
      if (stlLoading) stlLoading.textContent = "\u274c 3D\u6a21\u578b\u52a0\u8f7d\u5931\u8d25: " + err.message;
      // Fallback: simple cube so view is not empty
      try {
        modelPivot.add(new THREE.Mesh(
          new THREE.BoxGeometry(1,1,1),
          new THREE.MeshPhongMaterial({color:0xeeeeee,wireframe:true})
        ));
        modelLoaded = true;
        modelPivot.add(new THREE.AxesHelper(1.5));
        modelPivot.add(new THREE.ArrowHelper(
          new THREE.Vector3(-1, 0, 0),
          new THREE.Vector3(-0.8, 0, 0),
          1.2, 0x00ff00, 0.3, 0.15
        ));
      } catch(e2) { console.error("Fallback failed:", e2); }

    });

  var ro = new ResizeObserver(function() {
    var w = container.clientWidth, h = container.clientHeight;
    if (w > 0 && h > 0) {
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    }
  });
  ro.observe(container);
  animate3D();
}

function animate3D() {
  requestAnimationFrame(animate3D);
  if (controls) controls.update();
  if (renderer && scene && camera) renderer.render(scene, camera);
}

function updateAttitude(rollDeg, pitchDeg, yawDeg, mode) {
  lastV6xData = Date.now();
  if (mode !== undefined) { if (mode & 0x80) setArmUI(true); else setArmUI(false); }
  if (attitudeDisplay) {
    attitudeDisplay.textContent = "roll " + rollDeg.toFixed(1) + "\u00b0  pitch " + pitchDeg.toFixed(1) + "\u00b0  yaw " + yawDeg.toFixed(1) + "\u00b0";
    attitudeDisplay.className = "attitude-label";
  }
  if (modelLoaded && modelPivot) {
    // Use quaternions to avoid gimbal lock.
    // Apply in intrinsic local-frame order: Yaw (Green/Y) -> Pitch (Red/X) -> Roll (Blue/Z)
    // Quaternion multiplication is right-to-left: Q = qRoll * qPitch * qYaw
    var rad = THREE.MathUtils.degToRad;
    if (!updateAttitude.qYaw) updateAttitude.qYaw = new THREE.Quaternion();
    if (!updateAttitude.qPitch) updateAttitude.qPitch = new THREE.Quaternion();
    if (!updateAttitude.qRoll) updateAttitude.qRoll = new THREE.Quaternion();
    if (!updateAttitude.vY) updateAttitude.vY = new THREE.Vector3(0,1,0);
    if (!updateAttitude.vZ) updateAttitude.vZ = new THREE.Vector3(0,0,1);
    if (!updateAttitude.vX) updateAttitude.vX = new THREE.Vector3(1,0,0);
    updateAttitude.qYaw.setFromAxisAngle(updateAttitude.vY, rad(-yawDeg));  // Negate yaw direction
    updateAttitude.qPitch.setFromAxisAngle(updateAttitude.vZ, rad(pitchDeg));  // Pitch around Blue (Z)
    updateAttitude.qRoll.setFromAxisAngle(updateAttitude.vX, rad(rollDeg));  // Roll around Red (X)
    // Combine: qRoll * qPitch * qYaw
    modelPivot.quaternion.identity();
    modelPivot.quaternion.multiply(updateAttitude.qRoll);   // 3rd: roll
    modelPivot.quaternion.multiply(updateAttitude.qPitch);  // 2nd: pitch
    modelPivot.quaternion.multiply(updateAttitude.qYaw);    // 1st: yaw
  }
}

// ===== V6X timeout =====
setInterval(function() {
  if (stm32Connected && Date.now() - lastV6xData > 3000) {
    setV6xStatus(false);
  }
}, 3000);

// ===== V6X parser =====
function parseV6XData(text) {
  var m = text.match(/\[V6X\] roll=([-\d.]+) pitch=([-\d.]+) yaw=([-\d.]+) lat=([-\d.]+) lon=([-\d.]+) alt=([-\d.]+)(?: vx=[-\d.]+ vy=[-\d.]+ vz=[-\d.]+)? mode=(0x[0-9a-f]+) status=(\d+)/);
  if (m) {
    var vx=0, vy=0, vz=0;
    var m2 = text.match(/vx=([-\d.]+) vy=([-\d.]+) vz=([-\d.]+)/);
    if (m2) { vx=+m2[1]; vy=+m2[2]; vz=+m2[3]; }
    return { roll: +m[1], pitch: +m[2], yaw: +m[3], lat: +m[4], lon: +m[5], alt: +m[6], vx: vx, vy: vy, vz: vz, mode: m[7], status: +m[8] };
  }
  return null;
}

// ===== WebSocket =====
var wsUrl = (location.protocol === "https:" ? "wss:" : "ws:") + "//" + location.host;
var ws = null;
var reconnectTimer = null;

function connectWS() {
  if (ws && ws.readyState === WebSocket.OPEN) return;
  ws = new WebSocket(wsUrl);

  ws.onopen = function() {
    if (connInfo) connInfo.textContent = "WebSocket: \u5df2\u8fde\u63a5";
    clearTimeout(reconnectTimer);
    setStm32Status(true);
    var savedKey = sessionStorage.getItem("deepseek_api_key");
    var savedModel = sessionStorage.getItem("deepseek_model");
    if (savedKey) {
      ws.send(JSON.stringify({ type: "set_api_key", key: savedKey, model: savedModel || "deepseek-v4-flash" }));
    }
  };

  ws.onmessage = function(event) {
    try {
      var msg = JSON.parse(event.data);
      handleMessage(msg);
    } catch (e) {
      var text = event.data;
      appendLog(text);
      var parsed = parseV6XData(text);
      if (parsed) {
        setStm32Status(true);
        setV6xStatus(true);
        updateCharts(parsed);
        updateAttitude(parsed.roll, parsed.pitch, parsed.yaw, parsed.mode);
        updateSpeedDisplay(parsed);
      } else {
        appendData(text);
      }
    }
  };

  ws.onclose = function() {
    if (connInfo) connInfo.textContent = "WebSocket: \u5df2\u65ad\u5f00\uff0c\u91cd\u8fde\u4e2d...";
    setStm32Status(false);
    setV6xStatus(false);
    reconnectTimer = setTimeout(connectWS, 3000);
  };

  ws.onerror = function() { ws.close(); };
}

// ===== Message handler =====
function handleMessage(msg) {
  if (!msg || !msg.type) return;
  switch (msg.type) {
    case "status":
      if (msg.message && msg.message.indexOf("\u5df2\u8fde\u63a5") >= 0) {
        setStm32Status(true);
      } else {
        setStm32Status(false);
      }
      break;
    case "data":
      appendLog(msg.payload);
      var parsed = parseV6XData(msg.payload);
      if (parsed) {
        setStm32Status(true);
        setV6xStatus(true);
        updateCharts(parsed);
        updateAttitude(parsed.roll, parsed.pitch, parsed.yaw, parsed.mode);
        updateSpeedDisplay(parsed);
      }
      appendData(msg.payload);
      break;
    case "api_key_status":
      if (msg.valid) {
        chatInput.disabled = false; btnChatSend.disabled = false; chatInput.focus();
        appendChatMessage("system", "\u2705 API Key \u5df2\u751f\u6548\uff0c\u53ef\u4ee5\u5f00\u59cb\u5bf9\u8bdd\u4e86");
      }
      break;
    case "chat_status":
      if (msg.status === "thinking") showChatLoading();
      break;
    case "chat_reply":
      hideChatLoading(); appendChatMessage("ai", msg.reply);
      break;
    case "chat_error":
      hideChatLoading(); appendChatMessage("error", "\u274c " + msg.error);
      break;
    case "tx":
      appendTx("[TX] " + msg.payload);
      appendData("[发送] " + msg.payload);
      break;
    default:
      appendData(JSON.stringify(msg));
  }
}

// ===== Log =====
function appendLog(text) {
  logCache.push(text);
  if (logCache.length > MAX_LOG) logCache.shift();
  if (logCount) logCount.textContent = "(" + logCache.length + ")";
}

function appendData(text) {
  if (!dataList) return;
  var ph = dataList.querySelector(".placeholder");
  if (ph) ph.remove();
  var item = document.createElement("div");
  item.className = "data-item";
  var time = new Date().toLocaleTimeString("zh-CN", { hour12: false });
  var ts = document.createElement("span");
  ts.className = "timestamp"; ts.textContent = time;
  var ct = document.createElement("span");
  ct.textContent = text;
  item.appendChild(ts); item.appendChild(ct);
  dataList.appendChild(item);
  dataList.scrollTop = dataList.scrollHeight;
}

if (btnClear) {
  btnClear.addEventListener("click", function() {
    if (dataList) dataList.innerHTML = "";
    logCache = [];
    if (logCount) logCount.textContent = "(0)";
  });
}


function appendTx(cmd) {
  var el = document.getElementById("tx-list");
  var countEl = document.getElementById("tx-count");
  if (!el) return;
  var d = document.createElement("div");
  d.className = "tx-entry";
  var time = new Date().toLocaleTimeString("zh-CN", { hour12: false });
  d.textContent = "[" + time + "] " + cmd;
  el.appendChild(d);
  el.scrollTop = el.scrollHeight;
  if (countEl) countEl.textContent = "(" + el.children.length + ")";
  // Keep last 100
  while (el.children.length > 100) el.removeChild(el.firstChild);
}

// ===== Commands =====
function sendCommand(cmd) {
  if (!cmd.trim()) return;
  if (!ws || ws.readyState !== WebSocket.OPEN) { appendData("[系统] WebSocket 未连接"); return; }
  ws.send(cmd.trim());
  appendTx("[发送] " + cmd.trim());
  appendData("[发送] " + cmd.trim());
  cmdInput.value = "";
}

if (cmdSend) cmdSend.addEventListener("click", function() { sendCommand(cmdInput.value); });
if (cmdInput) cmdInput.addEventListener("keydown", function(e) { if (e.key === "Enter") sendCommand(cmdInput.value); });
if (quickBtns) {
  quickBtns.forEach(function(btn) {
    btn.addEventListener("click", function() { sendCommand(btn.dataset.cmd); });
  });
}

// ===== Motor Test =====
function stopAllMotors() {
  for (var k in motorOverrideTimers) {
    clearInterval(motorOverrideTimers[k]);
    delete motorOverrideTimers[k];
  }
  if (motorSliders) {
    motorSliders.forEach(function(s) { s.value = 0; });
  }
  for (var i = 0; i < 8; i++) {
    var el = document.getElementById("motor-val-" + i);
    if (el) el.textContent = "0";
  }
}
var motorSliders = document.querySelectorAll(".motor-slider");
var motorOverrideTimers = {};

function updateMotor(ch, displayVal) {
    var dVal = parseInt(displayVal);
    if (isNaN(dVal)) dVal = 0;
    if (dVal < -48) dVal = -48;
    if (dVal > 52) dVal = 52;
    var sendVal = dVal + 48;  /* 0→48(stop), 52→100(full), -48→0 */
    if (sendVal < 0) sendVal = 0;
    if (sendVal > 100) sendVal = 100;
    var cmd = "CMD:MOTOR:" + ch + ":" + sendVal;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(cmd);
    appendTx("[TX] " + cmd);
    document.getElementById("motor-val-" + ch).textContent = dVal;
}

if (motorSliders) {
    motorSliders.forEach(function(slider) {
        slider.addEventListener("input", function() {
            var ch = slider.dataset.ch;
            var val = parseInt(slider.value);
            updateMotor(ch, val);
            // Continuous sending while dragging (every 300ms)
            if (motorOverrideTimers[ch]) clearInterval(motorOverrideTimers[ch]);
            motorOverrideTimers[ch] = setInterval(function() {
                var sv = parseInt(slider.value);
                if (!isNaN(sv)) {
                    var sendVal = sv + 48;
                    if (sendVal < 0) sendVal = 0;
                    if (sendVal > 100) sendVal = 100;
                    if (ws && ws.readyState === WebSocket.OPEN) {
                        ws.send("CMD:MOTOR:" + ch + ":" + sendVal);
                    }
                }
            }, 300);
        });
        slider.addEventListener("change", function() {
            var ch = slider.dataset.ch;
            /* Auto-snap to center (0), keep sending 48=stop */
            slider.value = 0;
            document.getElementById("motor-val-" + ch).textContent = "0";
            if (motorOverrideTimers[ch]) {
                clearInterval(motorOverrideTimers[ch]);
                delete motorOverrideTimers[ch];
            }
            /* Start idle send (48 = stop) every 500ms */
            motorOverrideTimers[ch] = setInterval(function() {
                if (ws && ws.readyState === WebSocket.OPEN) {
                    ws.send("CMD:MOTOR:" + ch + ":48");
                }
            }, 500);
        });
    });
}

// Stop all
var btnStopAll = document.getElementById("btn-stop-all");
if (btnStopAll) {
    btnStopAll.addEventListener("click", function() {
        for (var ch = 0; ch < 8; ch++) {
            var slider = document.querySelector('.motor-slider[data-ch="' + ch + '"]');
            if (slider) slider.value = 0;
            document.getElementById("motor-val-" + ch).textContent = "0";
            if (motorOverrideTimers[ch]) {
                clearInterval(motorOverrideTimers[ch]);
                delete motorOverrideTimers[ch];
            }
        }
        var cmd = "CMD:DISARM";
        if (ws && ws.readyState === WebSocket.OPEN) ws.send(cmd);
        appendTx("[TX] " + cmd);
    });
}

// ===== AI =====
if (btnSetKey) {
  btnSetKey.addEventListener("click", function() {
    var key = apiKeyInput.value.trim();
    var model = modelSelect.value;
    if (!key) { appendChatMessage("error", "\u26a0\ufe0f \u8bf7\u8f93\u5165 API Key"); return; }
    if (!ws || ws.readyState !== WebSocket.OPEN) { appendChatMessage("error", "\u26a0\ufe0f WebSocket \u672a\u8fde\u63a5"); return; }
    ws.send(JSON.stringify({ type: "set_api_key", key: key, model: model }));
    sessionStorage.setItem("deepseek_api_key", key);
    sessionStorage.setItem("deepseek_model", model);
    apiKeyInput.value = "\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022";
  });
}
if (apiKeyInput) apiKeyInput.addEventListener("keydown", function(e) { if (e.key === "Enter" && btnSetKey) btnSetKey.click(); });

function appendChatMessage(role, text) {
  if (!chatMessages) return;
  var ph = chatMessages.querySelector(".chat-placeholder, .chat-loading");
  if (ph && role !== "user") ph.remove();
  var item = document.createElement("div");
  item.className = "chat-msg chat-" + role;
  var bubble = document.createElement("div");
  bubble.className = "chat-bubble";
  var ct = document.createElement("div");
  if (role === "user" || role === "ai") {
    var lb = document.createElement("div"); lb.className = "chat-label";
    lb.textContent = role === "user" ? "\u4f60" : "AI";
    bubble.appendChild(lb);
  }
  if (role === "ai") ct.className = "chat-ai-content";
  if (role === "error") ct.className = "chat-error-content";
  if (role === "system") ct.className = "chat-system-content";
  ct.textContent = text; bubble.appendChild(ct);
  item.appendChild(bubble); chatMessages.appendChild(item);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function showChatLoading() {
  if (!chatMessages || chatMessages.querySelector(".chat-loading")) return;
  var item = document.createElement("div");
  item.className = "chat-msg chat-ai chat-loading";
  var bubble = document.createElement("div"); bubble.className = "chat-bubble";
  var lb = document.createElement("div"); lb.className = "chat-label"; lb.textContent = "AI";
  bubble.appendChild(lb);
  var dots = document.createElement("div"); dots.className = "chat-dots";
  dots.innerHTML = "<span>.</span><span>.</span><span>.</span>";
  bubble.appendChild(dots); item.appendChild(bubble); chatMessages.appendChild(item);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function hideChatLoading() {
  if (!chatMessages) return;
  var el = chatMessages.querySelector(".chat-loading");
  if (el) el.remove();
}

function sendChatMessage() {
  var text = chatInput.value.trim();
  if (!text) return;
  if (!ws || ws.readyState !== WebSocket.OPEN) { appendChatMessage("error", "\u26a0\ufe0f WebSocket \u672a\u8fde\u63a5"); return; }
  appendChatMessage("user", text);
  ws.send(JSON.stringify({ type: "chat", message: text }));
  chatInput.value = "";
}

if (btnChatSend) btnChatSend.addEventListener("click", sendChatMessage);
if (chatInput) chatInput.addEventListener("keydown", function(e) { if (e.key === "Enter") sendChatMessage(); });

var savedKey = sessionStorage.getItem("deepseek_api_key");
if (savedKey && apiKeyInput) apiKeyInput.value = "\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022";

// ===== Init =====
document.addEventListener("DOMContentLoaded", function() {
  try { initCharts(); } catch(e) { console.error("Charts error:", e); }
  setStm32Status(false);
  setV6xStatus(false);
  connectWS();
  // Delay 3D init so container has layout dimensions
  setTimeout(init3D, 300);
});

// Motion command buttons
document.querySelectorAll(".btn-motion").forEach(function(btn) {
  btn.addEventListener("click", function() {
    var cmd = "CMD:" + btn.dataset.cmd;
    if (ws && ws.readyState === WebSocket.OPEN) { ws.send(cmd); appendTx("[TX] [BTN] " + cmd); }
  });
});


// ===== Gamepad =====
var gamepadConnected = false;
var gamepadIndex = -1;
var currentMode = "stabilize";
var modeList = ["stabilize", "manual", "depth_hold"];
var modeMap = { stabilize: 0, manual: 19, depth_hold: 2 };
var modeLabels = { stabilize: "Stabilize", manual: "Manual", depth_hold: "Depth Hold" };
var lastBtnState = {};
var gpPollId = null;
var gpSendTimer = null;

var gpStatus = document.getElementById("gamepad-status");
var joyLeftDot = document.getElementById("joy-left-dot");
var joyRightDot = document.getElementById("joy-right-dot");
var modeLabel = document.getElementById("mode-label");
var gpBtns = {
  lb: document.getElementById("gp-lb"), rb: document.getElementById("gp-rb"),
  x: document.getElementById("gp-x"), y: document.getElementById("gp-y"),
  a: document.getElementById("gp-a"), b: document.getElementById("gp-b")
};

window.addEventListener("gamepadconnected", function(e) {
  gamepadConnected = true;
  gamepadIndex = e.gamepad.index;
  if (gpStatus) {
    gpStatus.className = "gamepad-status gp-connected";
    gpStatus.innerHTML = '<span class="gp-icon">🎮</span><span class="gp-text">手柄: ' + e.gamepad.id.slice(0, 20) + '</span>';
  }
  if (!gpPollId) gpPollId = requestAnimationFrame(pollGamepad);
});

// Check for already-connected gamepads on page load
setTimeout(function(){
  var gp=navigator.getGamepads();
  for(var i=0;i<gp.length;i++){
    if(gp[i]&&gp[i].connected){
      gamepadConnected=true;
      gamepadIndex=gp[i].index;
      if(gpStatus){
        gpStatus.className='gamepad-status gp-connected';
        gpStatus.innerHTML='<span class=" gp-icon\>[GP]</span><span class=\gp-text\>Gamepad: '+gp[i].id.slice(0,20)+'</span>';
 }
 if(!gpPollId)gpPollId=requestAnimationFrame(pollGamepad);
 break;
 }
 }
},300);





window.addEventListener("gamepaddisconnected", function(e) {
  gamepadConnected = false;
  gamepadIndex = -1;
  if (gpStatus) {
    gpStatus.className = "gamepad-status";
    gpStatus.innerHTML = '<span class="gp-icon">🎮</span><span class="gp-text">等待手柄接入...</span>';
  }
  if (gpPollId) { cancelAnimationFrame(gpPollId); gpPollId = null; }
  if (gpSendTimer) { clearInterval(gpSendTimer); gpSendTimer = null; }
  resetJoyDots();
  resetCtrlBtns();
});

function resetJoyDots() {
  if (joyLeftDot)  joyLeftDot.style.transform = "translate(-50%,-50%)";
  if (joyRightDot) joyRightDot.style.transform = "translate(-50%,-50%)";
}

function resetCtrlBtns() {
  Object.values(gpBtns).forEach(function(b) { if (b) b.classList.remove("pressed"); });
  var lt = document.getElementById("trigger-lt-bar");
  var rt = document.getElementById("trigger-rt-bar");
  if (lt) { lt.classList.remove("active"); lt.style.width = "100%"; }
  if (rt) { rt.classList.remove("active"); rt.style.width = "100%"; }
}

function setBtnPressed(id, pressed) {
  var el = gpBtns[id] || document.getElementById("gp-" + id);
  if (!el) return;
  if (pressed) el.classList.add("pressed");
  else el.classList.remove("pressed");
}

function pollGamepad() {
  gpPollId = requestAnimationFrame(pollGamepad);
  if (!gamepadConnected || gamepadIndex < 0) return;
  var gp = navigator.getGamepads()[gamepadIndex];
  if (!gp) return;

  var lx = gp.axes[0] || 0;
  var ly = gp.axes[1] || 0;
  var rx = gp.axes[2] || 0;
  var ry = gp.axes[3] || 0;

  if (Math.abs(lx) < 0.08) lx = 0;
  if (Math.abs(ly) < 0.08) ly = 0;
  if (Math.abs(rx) < 0.08) rx = 0;
  if (Math.abs(ry) < 0.08) ry = 0;

  var range = 27;
  if (joyLeftDot)  joyLeftDot.style.transform = "translate(-50%,-50%) translate(" + (lx*range) + "px," + (ly*range) + "px)";
  if (joyRightDot) joyRightDot.style.transform = "translate(-50%,-50%) translate(" + (rx*range) + "px," + (ry*range) + "px)";

  // Button visualization
  for (var i = 0; i < 4; i++) {
    var btn = gp.buttons[i];
    var names = ["a","b","x","y"];
    if (i < names.length) {
      if (btn.pressed && !lastBtnState[i]) handleGamepadButton(i);
      lastBtnState[i] = btn.pressed;
      setBtnPressed(names[i], btn.pressed);
    }
  }
  // LB/RB
  if (gp.buttons.length > 5) {
    if (gp.buttons[4].pressed && !lastBtnState[4]) handleGamepadButton(4);
    lastBtnState[4] = gp.buttons[4].pressed; setBtnPressed("lb", gp.buttons[4].pressed);
    if (gp.buttons[5].pressed && !lastBtnState[5]) handleGamepadButton(5);
    lastBtnState[5] = gp.buttons[5].pressed; setBtnPressed("rb", gp.buttons[5].pressed);
  }

  // Triggers
  var ltVal = gp.buttons.length > 6 ? (gp.buttons[6].value || 0) : 0;
  var rtVal = gp.buttons.length > 7 ? (gp.buttons[7].value || 0) : 0;
  var ltBar = document.getElementById("trigger-lt-bar");
  var rtBar = document.getElementById("trigger-rt-bar");
  var ltValEl = document.getElementById("trigger-lt-val");
  var rtValEl = document.getElementById("trigger-rt-val");
  if (ltBar) {
    ltBar.style.width = Math.round(ltVal * 100) + "%";
    if (ltVal > 0.3) ltBar.classList.add("active"); else ltBar.classList.remove("active");
  }
  if (rtBar) {
    rtBar.style.width = Math.round(rtVal * 100) + "%";
    if (rtVal > 0.3) rtBar.classList.add("active"); else rtBar.classList.remove("active");
  }
  if (ltValEl) ltValEl.textContent = Math.round(ltVal * 100);
  if (rtValEl) rtValEl.textContent = Math.round(rtVal * 100);

  window._gpAxes = { lx: lx, ly: ly, rx: rx, ry: ry, lt: ltVal, rt: rtVal };
}

// Throttled send: 50ms = 20Hz
if (!gpSendTimer) {
  gpSendTimer = setInterval(function() {
    if (!gamepadConnected || !window._gpAxes) return;
    var a = window._gpAxes;
    var hasInput = a.lx || a.ly || a.lt || a.rt;
    if (!hasInput) return;
    var x = Math.round(-a.ly * 10000);
    var y = Math.round(-a.lx * 10000);
    var z = Math.round((a.rt - a.lt) * 10000);
    var r = Math.round(-a.rx * 10000);
    var gcmd = "GAMEPAD:" + x + ":" + y + ":" + z + ":" + r + ":" + currentMode;
    if (ws && ws.readyState === WebSocket.OPEN) { ws.send(gcmd); if (!window._lastGpLog || Date.now() - window._lastGpLog > 500) { appendTx("[TX] [GP] " + gcmd); window._lastGpLog = Date.now(); } }
  }, 50);
}

function handleGamepadButton(btnIdx) {
  switch(btnIdx) {
    case 0: cycleMode(); break;
    case 1: if (ws && ws.readyState === WebSocket.OPEN) { stopAllMotors(); ws.send("CMD:DISARM"); setArmUI(false); } appendTx("[TX] [GP:B] CMD:DISARM"); break;
    case 2: if (ws && ws.readyState === WebSocket.OPEN) { stopAllMotors(); ws.send("CMD:ARM"); setArmUI(true); } appendTx("[TX] [GP:X] CMD:ARM"); break;
  }
}

function cycleMode() {
  var idx = modeList.indexOf(currentMode);
  idx = (idx + 1) % modeList.length;
  currentMode = modeList[idx];
  updateModeUI();
  var modeVal = modeMap[currentMode];
  if (modeVal !== undefined) {
    var cmd = "CMD:SET_MODE:" + modeVal;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(cmd);
    appendTx("[TX] [GP:A] " + cmd);
  }
}

function updateModeUI() {
  document.querySelectorAll(".btn-mode").forEach(function(b) {
    b.classList.toggle("mode-active", b.dataset.mode === currentMode);
  });
  if (modeLabel) modeLabel.textContent = modeLabels[currentMode];
}

var btnArmOn = document.querySelector(".btn-arm.arm-on");
var btnArmOff = document.querySelector(".btn-arm.arm-off");
function setArmUI(armed) {
  if (btnArmOn && btnArmOff) {
    btnArmOn.classList.toggle("arm-active", armed);
    btnArmOff.classList.toggle("arm-active", !armed);
  }
}
setArmUI(false);
if (btnArmOn) btnArmOn.addEventListener("click", function() {
  if (ws && ws.readyState === WebSocket.OPEN) { stopAllMotors(); ws.send("CMD:ARM"); appendTx("[TX] [BTN] CMD:ARM"); }
  setArmUI(true);
});
if (btnArmOff) btnArmOff.addEventListener("click", function() {
  if (ws && ws.readyState === WebSocket.OPEN) { stopAllMotors(); ws.send("CMD:DISARM"); appendTx("[TX] [BTN] CMD:DISARM"); }
  setArmUI(false);
});
document.querySelectorAll(".btn-mode").forEach(function(btn) {
  btn.addEventListener("click", function() {
    currentMode = btn.dataset.mode;
    updateModeUI();
    var modeVal = modeMap[currentMode];
    if (modeVal !== undefined) {
      var cmd = "CMD:SET_MODE:" + modeVal;
      if (ws && ws.readyState === WebSocket.OPEN) { ws.send(cmd); }
      appendTx("[TX] " + cmd);
    }
  });
});



// ===== Bottom Drawer =====
var gpDrawer = document.getElementById("gp-drawer");
var gpDrawerToggle = document.getElementById("gp-drawer-toggle");
if (gpDrawer && gpDrawerToggle) {
  gpDrawer.classList.add("collapsed");
  gpDrawerToggle.addEventListener("click", function() {
    gpDrawer.classList.toggle("collapsed");
  });
}
// Check for gamepads already connected
setTimeout(function(){var gp=navigator.getGamepads();for(var i=0;i<gp.length;i++){if(gp[i]&&gp[i].connected){gamepadConnected=true;gamepadIndex=gp[i].index;if(gpStatus){gpStatus.className='gamepad-status gp-connected';gpStatus.innerHTML='[GP] connected';}if(!gpPollId)gpPollId=requestAnimationFrame(pollGamepad);break;}}},300);





