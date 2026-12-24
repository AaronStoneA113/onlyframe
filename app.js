const canvas = document.getElementById("stageCanvas");
const ctx = canvas.getContext("2d");
const emptyState = document.getElementById("emptyState");
const dropOverlay = document.getElementById("windowDropOverlay");
const redactDetails = document.getElementById("redactDetails");
const toastEl = document.getElementById("toast");

let sourceImg = null;
let redactions = [];
let redoStack = [];
let activeTool = "blur";
let activeRatio = "auto";
let activeBg = "linear-gradient(135deg, #1e293b, #0f172a)";
let dragStart = null;
let dragCurrent = null;
let dragDepth = 0;

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => (toastEl.hidden = true), 1600);
}

function loadImageFile(file) {
  if (!file || !file.type.startsWith("image/")) return;
  const img = new Image();
  img.onload = () => {
    sourceImg = img;
    redactions = [];
    redoStack = [];
    emptyState.hidden = true;
    canvas.hidden = false;
    document.getElementById("copyBtn").disabled = false;
    document.getElementById("downloadBtn").disabled = false;
    updateButtons();
    render();
  };
  img.src = URL.createObjectURL(file);
}

function updateButtons() {
  document.getElementById("undoBtn").disabled = redactions.length === 0;
  document.getElementById("redoBtn").disabled = redoStack.length === 0;
  document.getElementById("clearRedactBtn").disabled = redactions.length === 0;
}

function getTargetDimensions(imgW, imgH, pad) {
  const minW = imgW + pad * 2;
  const minH = imgH + pad * 2;
  if (activeRatio === "auto") return { totalW: minW, totalH: minH };

  const [rw, rh] = activeRatio.split(":").map(Number);
  const targetRatio = rw / rh;
  if (minW / minH > targetRatio) {
    return { totalW: minW, totalH: Math.round(minW / targetRatio) };
  }
  return { totalW: Math.round(minH * targetRatio), totalH: minH };
}

function drawBackground(w, h) {
  if (activeBg === "blur-photo" && sourceImg) {
    ctx.save();
    const scale = Math.max(w / sourceImg.width, h / sourceImg.height) * 1.15;
    const bw = sourceImg.width * scale;
    const bh = sourceImg.height * scale;
    ctx.filter = "blur(36px) brightness(0.75)";
    ctx.drawImage(sourceImg, (w - bw) / 2, (h - bh) / 2, bw, bh);
    ctx.restore();
    return;
  }
  if (activeBg.startsWith("linear-gradient")) {
    const matches = activeBg.match(/#[0-9a-fA-F]{6}/g) || ["#1e293b", "#0f172a"];
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, matches[0]);
    grad.addColorStop(1, matches[1] || matches[0]);
    ctx.fillStyle = grad;
  } else {
    ctx.fillStyle = activeBg;
  }
  ctx.fillRect(0, 0, w, h);
}

function roundRectPath(c, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + rad, y);
  c.arcTo(x + w, y, x + w, y + h, rad);
  c.arcTo(x + w, y + h, x, y + h, rad);
  c.arcTo(x, y + h, x, y, rad);
  c.arcTo(x, y, x + w, y, rad);
  c.closePath();
}

function applyRedaction(box, imgX, imgY) {
  const x = Math.min(box.x1, box.x2) + imgX;
  const y = Math.min(box.y1, box.y2) + imgY;
  const w = Math.abs(box.x2 - box.x1);
  const h = Math.abs(box.y2 - box.y1);
  if (w < 4 || h < 4) return;

  if (box.tool === "solid") {
    ctx.fillStyle = "#0b0d10";
    ctx.fillRect(x, y, w, h);
  } else if (box.tool === "blur") {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.filter = "blur(12px)";
    ctx.drawImage(sourceImg, imgX, imgY);
    ctx.restore();
  } else if (box.tool === "pixelate") {
    const size = 12;
    const tmp = document.createElement("canvas");
    tmp.width = Math.max(1, Math.floor(w / size));
    tmp.height = Math.max(1, Math.floor(h / size));
    tmp.getContext("2d").drawImage(canvas, x, y, w, h, 0, 0, tmp.width, tmp.height);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tmp, 0, 0, tmp.width, tmp.height, x, y, w, h);
    ctx.restore();
  }
}

let lastImgOffset = { x: 0, y: 0 };

function render() {
  if (!sourceImg) return;
  const pad = Number(document.getElementById("paddingRange").value);
  const rad = Number(document.getElementById("radiusRange").value);
  const shadow = document.getElementById("shadowCheck").checked;

  const { totalW, totalH } = getTargetDimensions(sourceImg.width, sourceImg.height, pad);
  const imgX = Math.round((totalW - sourceImg.width) / 2);
  const imgY = Math.round((totalH - sourceImg.height) / 2);
  lastImgOffset = { x: imgX, y: imgY };

  canvas.width = totalW;
  canvas.height = totalH;
  drawBackground(totalW, totalH);

  ctx.save();
  if (shadow && pad > 0) {
    ctx.shadowColor = "rgba(0, 0, 0, 0.45)";
    ctx.shadowBlur = Math.max(12, pad * 0.6);
    ctx.shadowOffsetY = Math.max(4, pad * 0.2);
  }
  roundRectPath(ctx, imgX, imgY, sourceImg.width, sourceImg.height, rad);
  ctx.fillStyle = "#000";
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundRectPath(ctx, imgX, imgY, sourceImg.width, sourceImg.height, rad);
  ctx.clip();
  ctx.drawImage(sourceImg, imgX, imgY);
  for (const box of redactions) applyRedaction(box, imgX, imgY);
  ctx.restore();

  if (dragStart && dragCurrent) {
    const rx = Math.min(dragStart.x, dragCurrent.x) + imgX;
    const ry = Math.min(dragStart.y, dragCurrent.y) + imgY;
    const rw = Math.abs(dragCurrent.x - dragStart.x);
    const rh = Math.abs(dragCurrent.y - dragStart.y);
    ctx.save();
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(rx, ry, rw, rh);
    ctx.restore();
  }
}

function toImageCoords(e) {
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  return {
    x: (e.clientX - rect.left) * scaleX - lastImgOffset.x,
    y: (e.clientY - rect.top) * scaleY - lastImgOffset.y,
  };
}

redactDetails.addEventListener("toggle", () => {
  canvas.classList.toggle("redact-active", redactDetails.open);
});

canvas.addEventListener("mousedown", (e) => {
  if (!sourceImg || !redactDetails.open) return;
  dragStart = toImageCoords(e);
  dragCurrent = dragStart;
});

window.addEventListener("mousemove", (e) => {
  if (!dragStart) return;
  dragCurrent = toImageCoords(e);
  render();
});

window.addEventListener("mouseup", () => {
  if (!dragStart || !dragCurrent) return;
  if (Math.abs(dragCurrent.x - dragStart.x) >= 4 && Math.abs(dragCurrent.y - dragStart.y) >= 4) {
    redactions.push({ x1: dragStart.x, y1: dragStart.y, x2: dragCurrent.x, y2: dragCurrent.y, tool: activeTool });
    redoStack = [];
    updateButtons();
  }
  dragStart = null;
  dragCurrent = null;
  render();
});

document.getElementById("fileInput").onchange = (e) => loadImageFile(e.target.files[0]);

window.addEventListener("paste", (e) => {
  const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith("image/"));
  if (item) loadImageFile(item.getAsFile());
});

window.addEventListener("dragenter", (e) => {
  if (e.dataTransfer?.types?.includes("Files")) {
    dragDepth++;
    dropOverlay.hidden = false;
  }
});
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlay.hidden = true;
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropOverlay.hidden = true;
  loadImageFile(e.dataTransfer.files[0]);
});

document.querySelectorAll(".ratio-btn").forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll(".ratio-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    activeRatio = btn.dataset.ratio;
    render();
  };
});

document.querySelectorAll(".seg-btn").forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll(".seg-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    activeTool = btn.dataset.tool;
  };
});

document.querySelectorAll(".bg-swatch").forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll(".bg-swatch").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    activeBg = btn.dataset.bg;
    render();
  };
});

document.getElementById("customBgInput").oninput = (e) => {
  document.querySelectorAll(".bg-swatch").forEach((b) => b.classList.remove("active"));
  activeBg = e.target.value;
  document.getElementById("customBgHex").textContent = activeBg;
  render();
};

document.getElementById("paddingRange").oninput = (e) => {
  document.getElementById("paddingVal").textContent = `${e.target.value}px`;
  render();
};
document.getElementById("radiusRange").oninput = (e) => {
  document.getElementById("radiusVal").textContent = `${e.target.value}px`;
  render();
};
document.getElementById("shadowCheck").onchange = render;

document.getElementById("undoBtn").onclick = () => {
  if (!redactions.length) return;
  redoStack.push(redactions.pop());
  updateButtons();
  render();
};
document.getElementById("redoBtn").onclick = () => {
  if (!redoStack.length) return;
  redactions.push(redoStack.pop());
  updateButtons();
  render();
};
document.getElementById("clearRedactBtn").onclick = () => {
  redactions = [];
  redoStack = [];
  updateButtons();
  render();
};

document.getElementById("copyBtn").onclick = () => {
  canvas.toBlob((blob) => {
    if (!blob) return;
    navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    showToast("Copied image to clipboard");
  }, "image/png");
};

document.getElementById("downloadBtn").onclick = () => {
  const mime = document.getElementById("formatSelect").value;
  const a = document.createElement("a");
  a.download = `onlyframe.${mime.split("/")[1]}`;
  a.href = canvas.toDataURL(mime, 0.94);
  a.click();
};

document.getElementById("themeToggleBtn").onclick = (e) => {
  document.body.classList.toggle("light");
  e.target.textContent = document.body.classList.contains("light") ? "☾" : "☀";
};

const smokeBtn = document.getElementById("smokeBtn");
const smokePopover = document.getElementById("smokePopover");
smokeBtn.onclick = () => {
  const open = smokePopover.hidden;
  smokePopover.hidden = !open;
  smokeBtn.setAttribute("aria-expanded", String(open));
};
document.getElementById("smokeCloseBtn").onclick = () => {
  smokePopover.hidden = true;
  smokeBtn.setAttribute("aria-expanded", "false");
};

window.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z") return;
  if (e.shiftKey) {
    if (redoStack.length) {
      e.preventDefault();
      redactions.push(redoStack.pop());
      updateButtons();
      render();
    }
  } else if (redactions.length) {
    e.preventDefault();
    redoStack.push(redactions.pop());
    updateButtons();
    render();
  }
});
