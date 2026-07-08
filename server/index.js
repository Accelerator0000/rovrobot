const net = require("net");
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const https = require("https");

const TCP_PORT = 8888;
const HTTP_PORT = 8080;
const PUBLIC_DIR = path.join(__dirname, "..", "public");
const SUMMARY_FILE = path.join(__dirname, "..", "对话摘要.json");

// ── 编码自动检测 ──────────────────────────────────────
const decoderUTF8 = new TextDecoder("utf-8", { fatal: false });
const decoderGBK = new TextDecoder("gbk");

function decodeData(buf) {
  const utf8 = decoderUTF8.decode(buf);
  if (utf8.includes("\uFFFD")) {
    return decoderGBK.decode(buf);
  }
  return utf8;
}

// ── TCP 服务端 ────────────────────────────────────────
let stm32Client = null;

function startTCPServer() {
  const tcpServer = net.createServer((socket) => {
    const addr = `${socket.remoteAddress}:${socket.remotePort}`;
    console.log(`[TCP] ✅ STM32 已连接 (${addr})`);
    stm32Connected = true;
    broadcast({ type: "status", message: "STM32 已连接" });

    if (stm32Client) { stm32Client.destroy(); }
    stm32Client = socket;

    let buffer = "";
    socket.on("data", (data) => {
      buffer += decodeData(data);
      const parts = buffer.split(/\r\n|\n\r|\n|\r/);
      buffer = parts.pop();
      for (const msg of parts) {
        if (msg.length > 0) {
          const trimmed = msg.trim();
          if (trimmed) {
            console.log(`[TCP → WS] ${trimmed}`);
            lastDataTime = Date.now();
            pushStm32Data(trimmed, new Date().toLocaleTimeString("zh-CN", { hour12: false }));
            broadcast({ type: "data", payload: trimmed });
          }
        }
      }
    });

    socket.on("close", () => {
      console.log(`[TCP] STM32 已断开`);
      stm32Connected = false;
      broadcast({ type: "status", message: "等待 STM32 连接..." });
      if (stm32Client === socket) stm32Client = null;
    });

    socket.on("error", (err) => {
      console.error(`[TCP] 连接错误: ${err.message}`);
    });
  });

  tcpServer.listen(TCP_PORT, "0.0.0.0", () => {
    console.log(`[TCP] 正在监听端口 ${TCP_PORT}，等待 STM32 连接...`);
  });

  tcpServer.on("error", (err) => {
    console.error(`[TCP] 服务器错误: ${err.message}`);
  });
}

// ── STM32 数据缓存 ────────────────────────────────────
const MAX_STM32_CACHE = 30;
const stm32DataCache = [];
let stm32Connected = false;
let lastDataTime = null;

function pushStm32Data(line, timeStr) {
  stm32DataCache.push({ time: timeStr, data: line });
  if (stm32DataCache.length > MAX_STM32_CACHE) {
    stm32DataCache.shift();
  }
}

// ── 对话摘要管理 ──────────────────────────────────────
function loadSummary() {
  try {
    if (fs.existsSync(SUMMARY_FILE)) {
      const raw = fs.readFileSync(SUMMARY_FILE, "utf-8");
      return JSON.parse(raw);
    }
  } catch (e) {
    console.warn(`[摘要] 读取失败，将新建: ${e.message}`);
  }
  return { recent: [], today_summary: "", yesterday: "", older: "", updated_at: null };
}

function saveSummary(summary) {
  try {
    summary.updated_at = new Date().toISOString();
    fs.writeFileSync(SUMMARY_FILE, JSON.stringify(summary, null, 2), "utf-8");
  } catch (e) {
    console.error(`[摘要] 写入失败: ${e.message}`);
  }
}

function summaryLine(question, answer) {
  const q = question.trim().substring(0, 24);
  const a = answer.trim().substring(0, 80).replace(/\n/g, " ");
  const d = new Date();
  const time = `${d.getFullYear().toString().slice(-2)}-${d.getMonth()+1}-${d.getDate()} ${d.toLocaleTimeString("zh-CN", { hour12: false })}`;
  return `[${time}] 问${q} → ${a}`;
}

function checkDayRollover(summary) {
  if (!summary.updated_at) return;
  const last = new Date(summary.updated_at);
  const now = new Date();
  if (last.toDateString() !== now.toDateString()) {
    if (summary.today_summary) {
      summary.yesterday = summary.today_summary;
      if (summary.yesterday) {
        summary.older = summary.yesterday.substring(0, 100);
      }
    }
    summary.today_summary = "";
    summary.recent = [];
  }
}

function addSummaryEntry(question, answer) {
  const summary = loadSummary();
  checkDayRollover(summary);
  summary.recent.push(summaryLine(question, answer));
  if (summary.recent.length > 20) {
    const lines = summary.recent.join("；");
    summary.today_summary = lines.substring(0, 300);
    summary.recent = [];
  }
  saveSummary(summary);
  return summary;
}

// ── AI 上下文构建 ─────────────────────────────────────
function buildAIContext(summary, question) {
  const now = new Date();
  const nowStr = now.toLocaleTimeString("zh-CN", { hour12: false });
  const parts = [];

  // ===== 告知 AI 当前系统状态（实时/离线 + 时间） =====
  let statusLine = `当前系统时间: ${nowStr}\n`;
  if (stm32Connected) {
    statusLine += "STM32 状态: ● 已连接（正在接收实时数据）";
  } else {
    statusLine += "STM32 状态: ○ 已断开（以下数据均为断开前的历史缓存）";
    if (lastDataTime) {
      const elapsed = Math.floor((now - lastDataTime) / 1000);
      statusLine += `，最后收到数据时间: 约${elapsed}秒前`;
    }
  }
  parts.push(statusLine);

  // ===== 传感器数据层 =====
  if (stm32DataCache.length > 0) {
    if (stm32Connected) {
      parts.push("=== 当前传感器数据（实时）===");
    } else {
      parts.push("=== 传感器数据（历史缓存 — STM32 已断开）===");
    }
    // 倒序显示（最新的在前）
    const dataLines = [];
    for (let i = stm32DataCache.length - 1; i >= 0; i--) {
      dataLines.push(`[${stm32DataCache[i].time}] ${stm32DataCache[i].data}`);
    }
    parts.push(dataLines.join("\n"));
  } else {
    parts.push("=== 传感器数据 ===");
    parts.push("（无）");
  }

  // ===== 对话记忆层 =====
  const memParts = [];
  if (summary.older) memParts.push(`[早期记录] ${summary.older}`);
  if (summary.yesterday) memParts.push(`[昨天] ${summary.yesterday}`);
  if (summary.today_summary) memParts.push(`[今天] ${summary.today_summary}`);
  if (summary.recent.length > 0) memParts.push(`[最近对话] ${summary.recent.join("；")}`);
  if (memParts.length > 0) {
    parts.push("=== 对话记忆 ===");
    parts.push(memParts.join("\n"));
  }

  parts.push(`用户问题: ${question}`);
  return parts.join("\n\n");
}


// ── 执行 AI 指令 ──────────────────────────────────────
function executeAICmds(reply) {
  const cmdRegex = /\[CMD:(.*?)\]/g;
  let match;
  let hasCmd = false;
  while ((match = cmdRegex.exec(reply)) !== null) {
    const cmd = match[1].trim();
    if (cmd) {
      console.log(`[AI → CMD] ${cmd}`);
      hasCmd = true;
      if (stm32Client && !stm32Client.destroyed) {
        stm32Client.write(cmd + "\r\n");
        broadcast({ type: "tx", payload: "[AI→TCP] " + cmd });
      } else {
        console.log(`[AI → CMD] STM32 未连接，无法发送: ${cmd}`);
      }
    }
  }
  if (!hasCmd) {
    console.log(`[AI → CMD] 无指令`);
  }
}

// ── DeepSeek API ──────────────────────────────────────
let apiKey = null;
let apiModel = "deepseek-v4-flash";

const SYSTEM_PROMPT = `你是水下机器人"AI 助手"，运行在 PC 端监控系统中。

你既可以和用户正常闲聊，也能回答关于机器人和传感器数据的问题。

【核心回答风格 — 适度拓展】
- 先直接回答用户的问题，给出核心信息。
- 然后自然地顺一句相关拓展（反问、建议、补充信息等），让对话能继续。
- 不要在回答的开头或结尾写"总体分析"或"解释说明"段落。
- 不确定的地方直接抛出问题反问用户。

【数据时效性 — 仅当用户问机器人状态/数据时生效】
- 如果 STM32 已断开，先告知"STM32 当前已断开连接"，再补充"断开前的历史数据显示……"。
- 如果 STM32 已断开，不能说"当前"或"现在"的数据怎么样。
- 如果 STM32 正在连接，则数据是实时的，可以直接回答"当前"状态。

【发送指令到机器人】
当用户要求执行操作时，在回复末尾夹带 [CMD:具体指令]
可用指令列表：
  解锁飞控 → [CMD:CMD:ARM]
  上锁飞控 → [CMD:CMD:DISARM]
  切换自稳/Stabilize模式 → [CMD:CMD:SET_MODE:0]
  切换手动/Manual模式 → [CMD:CMD:SET_MODE:19]
  切换定深/Depth Hold模式 → [CMD:CMD:SET_MODE:2]
  电机测试（油门0~100）→ 例: M1电机50% → [CMD:CMD:MOTOR:0:50]
  前进 → [CMD:CMD:FORWARD:距离米] 例: 前进1米 → [CMD:CMD:FORWARD:1]
  后退 → [CMD:CMD:BACK:距离米]
  左移 → [CMD:CMD:LEFT:距离米]
  右移 → [CMD:CMD:RIGHT:距离米]
  下潜 → [CMD:CMD:DEPTH:深度米] 例: 下潜1米 → [CMD:CMD:DEPTH:1]
  停止所有动作 → [CMD:CMD:STOP:0]
不需要操作时不要夹带。

【回答风格示例】
- 问鱼类 → 先列出鱼类，再问"你想了解哪种的具体特征？"
- 问状态 → 先说连接状态和有效数据，再问"需要我帮你分析什么？"
- 闲聊 → 自然对话，适当延伸
- 不知道 → 直接反问，不要写分析段落

你不具备操作文件或执行命令的能力。`;

function callDeepSeek(messages) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      model: apiModel,
      messages: messages,
      temperature: 0.7,
      max_tokens: 2000,
    });
    const options = {
      hostname: "api.deepseek.com",
      path: "/v1/chat/completions",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`,
      },
    };
    const req = https.request(options, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        try {
          const json = JSON.parse(data);
          if (res.statusCode !== 200) {
            reject(new Error(json.error?.message || `HTTP ${res.statusCode}`));
          } else {
            resolve(json.choices[0].message.content);
          }
        } catch {
          reject(new Error(`解析响应失败: ${data.substring(0, 200)}`));
        }
      });
    });
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

// ── WebSocket ─────────────────────────────────────────
const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const clients = new Set();

function createWSFrame(payload, opcode = 0x1) {
  const buf = Buffer.from(payload, "utf-8");
  const len = buf.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, buf]);
}

function parseWSFrame(buffer) {
  if (buffer.length < 2) return null;
  const opcode = buffer[0] & 0x0F;
  const masked = (buffer[1] & 0x80) !== 0;
  let payloadLen = buffer[1] & 0x7F;
  let offset = 2;
  if (payloadLen === 126) {
    if (buffer.length < 4) return null;
    payloadLen = buffer.readUInt16BE(2);
    offset = 4;
  } else if (payloadLen === 127) {
    if (buffer.length < 10) return null;
    payloadLen = Number(buffer.readBigUInt64BE(2));
    offset = 10;
  }
  const maskLen = masked ? 4 : 0;
  const totalLen = offset + maskLen + payloadLen;
  if (buffer.length < totalLen) return null;
  let payload;
  if (masked) {
    const maskKey = buffer.slice(offset, offset + 4);
    payload = Buffer.alloc(payloadLen);
    for (let i = 0; i < payloadLen; i++)
      payload[i] = buffer[offset + 4 + i] ^ maskKey[i % 4];
  } else {
    payload = buffer.slice(offset + maskLen, offset + maskLen + payloadLen);
  }
  return { opcode, payload, totalLen };
}

// ── AI 聊天处理 ───────────────────────────────────────
async function handleChat(socket, question) {
  if (!apiKey) {
    socket.write(createWSFrame(JSON.stringify({
      type: "chat_error", error: "请先设置 API Key"
    })));
    return;
  }

  socket.write(createWSFrame(JSON.stringify({
    type: "chat_status", status: "thinking"
  })));

  try {
    const summary = loadSummary();
    const context = buildAIContext(summary, question);
    const messages = [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: context },
    ];

    const reply = await callDeepSeek(messages);
    addSummaryEntry(question, reply);

    // 提取并执行 AI 指令
    executeAICmds(reply);

    // 去掉 [CMD:] 标记再显示
    const displayReply = reply.replace(/\[CMD:.*?\]/g, "").trim();
    if (!displayReply) {
      socket.write(createWSFrame(JSON.stringify({
        type: "chat_reply", reply: "✅ 指令已发送"
      })));
    } else {
      socket.write(createWSFrame(JSON.stringify({
        type: "chat_reply", reply: displayReply
      })));
    }
  } catch (err) {
    console.error(`[AI] 错误: ${err.message}`);
    socket.write(createWSFrame(JSON.stringify({
      type: "chat_error", error: err.message
    })));
  }
}

// ── HTTP ──────────────────────────────────────────────
const server = http.createServer((req, res) => {
  const decodedUrl = decodeURIComponent(req.url);
  let filePath = path.join(PUBLIC_DIR, decodedUrl === "/" ? "index.html" : decodedUrl);
  if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); res.end("Forbidden"); return; }
  const ext = path.extname(filePath);
  const mimeMap = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".stl": "application/sla",
  };
  // Handle favicon.ico gracefully
  if (decodedUrl === "/favicon.ico") { res.writeHead(204); res.end(); return; }

  fs.readFile(filePath, (err, content) => {
    if (err) { res.writeHead(404); res.end("Not Found"); }
    else {
      var headers = { "Content-Type": mimeMap[ext] || "text/plain" };
      // No-cache for dev
      if (ext === ".html" || ext === ".js" || ext === ".css") {
        headers["Cache-Control"] = "no-cache, no-store, must-revalidate";
        headers["Pragma"] = "no-cache";
        headers["Expires"] = "0";
      }
      res.writeHead(200, headers);
      res.end(content);
    }
  });
});

server.on("upgrade", (req, socket, head) => {
  const key = req.headers["sec-websocket-key"];
  if (!key) { socket.destroy(); return; }
  const accept = crypto.createHash("sha1").update(key + WS_GUID).digest("base64");
  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\n" +
    "Upgrade: websocket\r\nConnection: Upgrade\r\n" +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  console.log(`[WS] 新客户端连接 (当前 ${clients.size + 1} 个)`);
  socket.write(createWSFrame(JSON.stringify({
    type: "status",
    message: stm32Client ? "STM32 已连接" : "等待 STM32 连接...",
  })));

  let buffer = Buffer.alloc(0);
  socket.on("data", (data) => {
    buffer = Buffer.concat([buffer, data]);
    while (buffer.length > 0) {
      const frame = parseWSFrame(buffer);
      if (!frame) break;
      buffer = buffer.slice(frame.totalLen);
      if (frame.opcode === 0x8) { clients.delete(socket); socket.end(); return; }
      if (frame.opcode === 0x9) { socket.write(createWSFrame(frame.payload, 0xA)); continue; }
      if (frame.opcode === 0x1) {
        const text = frame.payload.toString("utf-8");

        try {
          const msg = JSON.parse(text);
          if (msg.type === "set_api_key") {
            apiKey = msg.key;
            if (msg.model) apiModel = msg.model;
            console.log(`[AI] API Key 已设置，模型: ${apiModel}`);
            socket.write(createWSFrame(JSON.stringify({
              type: "api_key_status", valid: true
            })));
            return;
          }
          if (msg.type === "chat") {
            handleChat(socket, msg.message);
            return;
          }
        } catch (e) {
          // 不是 JSON，走原有逻辑
        }

        console.log(`[WS → TCP] ${text}`);
        if (stm32Client && !stm32Client.destroyed) {
          stm32Client.write(text + "\r\n");
        } else {
          socket.write(createWSFrame(JSON.stringify({ type: "status", message: "STM32 未连接" })));
        }
      }
    }
  });

  socket.on("close", () => { clients.delete(socket); console.log(`[WS] 断开 (剩余 ${clients.size})`); });
  socket.on("error", () => clients.delete(socket));
  clients.add(socket);
});

function broadcast(data) {
  const json = JSON.stringify(data);
  for (const ws of clients) {
    try { ws.write(createWSFrame(json)); } catch (e) { /* ignore */ }
  }
}

// ── 启动 ───────────────────────────────────────────────
startTCPServer();
server.listen(HTTP_PORT, "0.0.0.0", () => {
  console.log(`[HTTP] 网页服务 → http://localhost:${HTTP_PORT}`);
});




