const colors = { grid: "#383047", text: "#b9afce", valence: "#c6a9ff", arousal: "#79e0c2" };

function surface(canvas) {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return null;
  const ratio = window.devicePixelRatio || 1;
  const w = Math.round(width * ratio), h = Math.round(height * ratio);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.font = "11px system-ui, sans-serif";
  return { ctx, width, height };
}

function rule(ctx, x1, y1, x2, y2, color = colors.grid) {
  ctx.beginPath();
  ctx.strokeStyle = color;
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

export function drawAffect(canvas, frame, voice = null) {
  const area = surface(canvas);
  if (!area) return;
  const { ctx, width, height } = area;
  const radius = Math.min(width / 2 - 8, (height - 37) / 2);
  const x = width / 2, y = height / 2;
  const fills = ["#342644", "#293343", "#302639", "#213838"];
  for (const [i, dx, dy] of [[0, -1, -1], [1, 0, -1], [2, -1, 0], [3, 0, 0]]) {
    ctx.fillStyle = fills[i];
    ctx.fillRect(x + dx * radius, y + dy * radius, radius, radius);
  }
  for (const r of [.5, .96]) {
    ctx.beginPath();
    ctx.strokeStyle = "#695a7f88";
    ctx.arc(x, y, radius * r, 0, 2 * Math.PI);
    ctx.stroke();
  }
  rule(ctx, x - radius, y, x + radius, y, "#88769a");
  rule(ctx, x, y - radius, x, y + radius, "#88769a");
  ctx.fillStyle = colors.text;
  ctx.textAlign = "center";
  ctx.fillText("+각성", x, y - radius - 5);
  ctx.fillText("−이완", x, y + radius + 13);
  for (const [label, dx, dy] of [["긴장", -.57, -.70], ["활력", .57, -.70], ["가라앉음", -.57, .77], ["평온", .57, .77]]) {
    ctx.fillText(label, x + dx * radius, y + dy * radius);
  }
  ctx.fillText("−부정", x - radius * .74, y - 5);
  ctx.fillText("+긍정", x + radius * .74, y - 5);
  for (const [point, glow, ink] of [[frame, "#ccaaff55", "#e4d2ff"], [voice, "#79e0c255", "#79e0c2"]]) {
    if (!point) continue;
    const px = x + point.valence * radius, py = y - point.arousal * radius;
    ctx.beginPath();
    ctx.fillStyle = glow;
    ctx.arc(px, py, 11, 0, 2 * Math.PI);
    ctx.fill();
    ctx.beginPath();
    ctx.fillStyle = ink;
    ctx.arc(px, py, 5, 0, 2 * Math.PI);
    ctx.fill();
  }
}

export function drawTimeline(canvas, take, selectedLine, events = []) {
  const area = surface(canvas);
  if (!area || !take) return;
  const { ctx, width, height } = area;
  const left = 34, right = width - 20, top = 12, bottom = height - 26;
  const duration = Math.max(1, take.duration ?? take.samples.at(-1)?.t ?? 0);
  const x = seconds => left + Math.min(seconds / duration, 1) * (right - left);
  const y = value => top + ((1 - value) / 2) * (bottom - top);
  ctx.fillStyle = "#151320";
  ctx.fillRect(left, top, right - left, bottom - top);
  if (selectedLine !== "") {
    const segment = take.segments.find(item => item.line === Number(selectedLine));
    if (segment) {
      ctx.fillStyle = "#9d79ed35";
      ctx.fillRect(x(segment.start), top, Math.max(2, x(segment.end ?? duration) - x(segment.start)), bottom - top);
    }
  }
  ctx.fillStyle = colors.text;
  ctx.textAlign = "right";
  for (const value of [-1, -.5, 0, .5, 1]) {
    rule(ctx, left, y(value), right, y(value), value === 0 ? "#655773" : colors.grid);
    ctx.fillText(String(value), left - 5, y(value) + 4);
  }
  ctx.setLineDash([3, 4]);
  for (const segment of take.segments.slice(1)) rule(ctx, x(segment.start), top, x(segment.start), bottom);
  ctx.setLineDash([]);
  for (const event of events) {
    if (event.elapsed > duration) continue;
    ctx.setLineDash([2, 4]);
    rule(ctx, x(event.elapsed), top, x(event.elapsed), bottom, "#ffc68d77");
    ctx.setLineDash([]);
    ctx.fillStyle = "#ffc68d";
    ctx.beginPath();
    ctx.arc(x(event.elapsed), top + 3, 3, 0, 2 * Math.PI);
    ctx.fill();
  }
  ctx.textAlign = "center";
  for (let i = 0; i <= 4; i++) {
    const seconds = duration * i / 4;
    ctx.fillText(Number(seconds.toFixed(1)) + "s", x(seconds), bottom + 17);
  }
  for (const axis of ["valence", "arousal"]) {
    ctx.beginPath();
    ctx.strokeStyle = colors[axis];
    ctx.lineWidth = 2;
    let open = false, previousTime = null;
    for (const sample of take.samples) {
      if (!Number.isFinite(sample[axis])) {
        open = false;
        continue;
      }
      const px = x(sample.t), py = y(sample[axis]);
      if (previousTime !== null && sample.t - previousTime > (take.maxGap ?? 2)) open = false;
      if (open) ctx.lineTo(px, py);
      else {
        ctx.moveTo(px, py);
        ctx.lineTo(px + .2, py);
      }
      open = true;
      previousTime = sample.t;
    }
    ctx.stroke();
    ctx.lineWidth = 1;
  }
}
