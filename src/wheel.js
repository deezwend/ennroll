import { playTick } from './audio.js';
import { sliceAngles } from './rules.js';

// Strictly NO blue or purple — vivid flat warm & natural colors
export const SLICE_COLORS = [
  '#D95D39', // terracotta
  '#DDA93B', // mustard
  '#3F7D58', // forest green
  '#B83A4B', // crimson
  '#C86D2D', // burnt orange
  '#6D8B3A', // olive
  '#E07A5F', // coral
  '#B8862D', // ochre
  '#8F2D3B', // deep maroon
  '#4F7744', // moss
  '#A44A3F', // brick
  '#D49A6A', // sandstone
];

export const USER_COLORS = [
  '#D96B27',
  '#3F7D58',
  '#DDA93B',
  '#B83A4B',
  '#6D8B3A',
  '#E07A5F',
  '#B8862D',
  '#A44A3F',
];

function getTextColor(hex) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62 ? '#181614' : '#FFFDF9';
}

function easeOutQuint(t) {
  return 1 - Math.pow(1 - t, 5);
}

export class WheelRenderer {
  constructor(canvas, pointerEl) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.pointerEl = pointerEl;
    this.options = [];
    this.emptyLabel = 'Seçenek Ekle';
    this.angle = 0; // radians
    this.animFrame = null;
    this.tickTimer = null;
    this.theme = {
      ringColor: '#F5F0E8',
      emptyBg: '#2D2925',
      emptyText: '#F5F0E8',
      borderColor: '#181614',
      fontFamily: 'Segoe UI, system-ui, sans-serif',
    };
    this.draw();
  }

  setTheme(theme) {
    if (!theme) return;
    this.theme = { ...this.theme, ...theme };
    this.draw();
  }

  setOptions(options) {
    this.options = options || [];
    this.draw();
  }

  getSliceIndexAtTop(angleRad, slices) {
    if (!slices.length) return -1;
    // Pointer is at -PI/2 (top of circle)
    const raw = (-Math.PI / 2 - angleRad) % (Math.PI * 2);
    const normalized = (raw + Math.PI * 2) % (Math.PI * 2);
    const found = slices.findIndex((s) => normalized < s.start + s.size);
    return found < 0 ? slices.length - 1 : found;
  }

  draw() {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const outerRadius = Math.min(w, h) / 2 - 10;
    const wheelRadius = outerRadius - 10;

    ctx.clearRect(0, 0, w, h);

    // Outer flat ring
    ctx.beginPath();
    ctx.arc(cx, cy, outerRadius, 0, Math.PI * 2);
    ctx.fillStyle = this.theme.ringColor;
    ctx.fill();

    if (this.options.length === 0) {
      ctx.beginPath();
      ctx.arc(cx, cy, wheelRadius, 0, Math.PI * 2);
      ctx.fillStyle = this.theme.emptyBg;
      ctx.fill();
      ctx.fillStyle = this.theme.emptyText;
      ctx.font = `700 22px ${this.theme.fontFamily}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.emptyLabel, cx, cy + 72);
      return;
    }

    const n = this.options.length;
    const slices = sliceAngles(this.options.map((o) => o.weight ?? 1));

    for (let i = 0; i < n; i++) {
      const opt = this.options[i];
      const step = slices[i].size;
      const start = this.angle + slices[i].start;
      const end = start + step;
      const fill = SLICE_COLORS[opt.color_index % SLICE_COLORS.length];

      ctx.beginPath();
      if (n === 1) {
        // Single option: fill the whole disc without a radial seam from the center
        ctx.arc(cx, cy, wheelRadius, 0, Math.PI * 2);
      } else {
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, wheelRadius, start, end);
        ctx.closePath();
      }
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = this.theme.borderColor;
      ctx.stroke();

      // Label
      ctx.save();
      ctx.translate(cx, cy);
      const midAngle = start + step / 2;
      const isLeftSide = Math.cos(midAngle) < 0;
      ctx.rotate(isLeftSide ? midAngle + Math.PI : midAngle);
      ctx.textAlign = isLeftSide ? 'left' : 'right';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = getTextColor(fill);

      const fontSize = n > 14 ? 14 : n > 10 ? 16 : n > 6 ? 18 : 21;
      ctx.font = `800 ${fontSize}px ${this.theme.fontFamily}`;

      const maxChars = n > 14 ? 14 : n > 8 ? 16 : 20;
      const label = opt.text.length > maxChars ? opt.text.slice(0, maxChars - 1) + '…' : opt.text;
      ctx.fillText(label, isLeftSide ? -(wheelRadius - 22) : wheelRadius - 22, 0);
      ctx.restore();
    }

    // Small rim pegs at slice dividers (none when a single slice fills the wheel)
    for (let i = 0; i < (n > 1 ? n : 0); i++) {
      const pegAngle = this.angle + slices[i].start;
      const px = cx + Math.cos(pegAngle) * (outerRadius - 5);
      const py = cy + Math.sin(pegAngle) * (outerRadius - 5);
      ctx.beginPath();
      ctx.arc(px, py, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = this.theme.borderColor;
      ctx.fill();
    }
  }

  triggerPointerTick() {
    playTick();
    if (!this.pointerEl) return;
    this.pointerEl.classList.add('tick');
    clearTimeout(this.tickTimer);
    this.tickTimer = setTimeout(() => {
      this.pointerEl.classList.remove('tick');
    }, 55);
  }

  stop() {
    if (this.animFrame) {
      cancelAnimationFrame(this.animFrame);
      this.animFrame = null;
    }
    if (this.tickTimer) {
      clearTimeout(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.pointerEl) {
      this.pointerEl.classList.remove('tick');
    }
  }

  spinTo(spinEvent, onDone) {
    this.stop();

    const slices = sliceAngles(
      spinEvent.slices?.map((s) => s.weight) ?? Array(spinEvent.total_options).fill(1),
    );
    const target = slices[spinEvent.target_index];
    const targetSliceCenter = target.start + spinEvent.stop_offset * target.size;

    // Normalize current angle to [0, 2*PI)
    const currentMod = ((this.angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    // We want: (finalAngle + targetSliceCenter) ≡ -PI/2 (mod 2*PI)
    const desiredMod = (((-Math.PI / 2 - targetSliceCenter) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    let delta = desiredMod - currentMod;
    if (delta <= 0) delta += Math.PI * 2;
    const totalRotation = spinEvent.extra_turns * Math.PI * 2 + delta;

    const startAngle = this.angle;
    const duration = spinEvent.duration_ms;
    const startTime = performance.now();
    let lastSlice = this.getSliceIndexAtTop(this.angle, slices);

    const frame = (now) => {
      const elapsed = Math.max(0, now - startTime);
      const t = Math.max(0, Math.min(1, elapsed / duration));
      const eased = easeOutQuint(t);
      this.angle = startAngle + totalRotation * eased;
      this.draw();

      const curSlice = this.getSliceIndexAtTop(this.angle, slices);
      if (curSlice !== lastSlice && t < 1) {
        lastSlice = curSlice;
        this.triggerPointerTick();
      }

      if (t < 1) {
        this.animFrame = requestAnimationFrame(frame);
      } else {
        this.animFrame = null;
        if (onDone) onDone();
      }
    };

    this.animFrame = requestAnimationFrame(frame);
  }
}

let activeConfettiFrame = null;

export function stopConfetti(canvas) {
  if (activeConfettiFrame) {
    cancelAnimationFrame(activeConfettiFrame);
    activeConfettiFrame = null;
  }
  const ctx = canvas?.getContext?.('2d');
  if (ctx && canvas) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
}

export function launchConfetti(canvas) {
  stopConfetti(canvas);
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const pieces = [];
  for (let i = 0; i < 95; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 4 + Math.random() * 9;
    pieces.push({
      x: w / 2,
      y: h * 0.42,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 5,
      size: 6 + Math.random() * 7,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.25,
      color: SLICE_COLORS[i % SLICE_COLORS.length],
      life: 1,
    });
  }

  const start = performance.now();

  const step = (now) => {
    const elapsed = Math.max(0, now - start);
    ctx.clearRect(0, 0, w, h);
    let alive = 0;
    for (const p of pieces) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.22;
      p.vx *= 0.99;
      p.rot += p.vrot;
      p.life = Math.max(0, 1 - elapsed / 2200);
      if (p.life > 0 && p.y < h + 40) {
        alive++;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = p.life;
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.65);
        ctx.restore();
      }
    }
    if (alive > 0 && elapsed < 2300) {
      activeConfettiFrame = requestAnimationFrame(step);
    } else {
      ctx.clearRect(0, 0, w, h);
      activeConfettiFrame = null;
    }
  };

  activeConfettiFrame = requestAnimationFrame(step);
}
