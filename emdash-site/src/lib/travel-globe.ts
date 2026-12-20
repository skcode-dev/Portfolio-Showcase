import land from "../data/globe-land.json";
import type { GlobeDestination } from "./globe-destinations";

type Vector = [number, number, number];
type ScreenPoint = { x: number; y: number; z: number };
type Marker = ScreenPoint & { index: number };

const radians = Math.PI / 180;
const vector = ([lon, lat]: number[]): Vector => {
	const longitude = lon * radians;
	const latitude = lat * radians;
	const cos = Math.cos(latitude);
	return [cos * Math.sin(longitude), Math.sin(latitude), cos * Math.cos(longitude)];
};
const dots = land.dots.map(([lon, lat]) => vector([lon / 10, lat / 10]));
const coasts = land.coastlines.map((ring) => ring.map(([lon, lat]) => vector([lon / 10, lat / 10])));
const grid: Vector[][] = [];
for (let lon = -180; lon < 180; lon += 30) {
	const line: Vector[] = [];
	for (let lat = -90; lat <= 90; lat += 3) line.push(vector([lon, lat]));
	grid.push(line);
}
for (let lat = -60; lat <= 60; lat += 30) {
	const line: Vector[] = [];
	for (let lon = -180; lon <= 180; lon += 3) line.push(vector([lon, lat]));
	grid.push(line);
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const wrap = (angle: number) => ((angle + 180) % 360 + 360) % 360 - 180;

export function initTravelGlobe(root: HTMLElement) {
	const canvas = root.querySelector<HTMLCanvasElement>("canvas");
	const interaction = root.querySelector<HTMLElement>("[data-globe-interaction]");
	const title = root.querySelector<HTMLElement>("[data-globe-title]");
	const visitsList = root.querySelector<HTMLElement>("[data-globe-visits]");
	if (!canvas || !interaction || !title || !visitsList) return;
	const context = canvas.getContext("2d");
	if (!context) return;
	const destinations: GlobeDestination[] = JSON.parse(root.dataset.locations || "[]");
	if (!destinations.length) return;

	const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
	const initial = { longitude: 125, latitude: 24 };
	let { longitude, latitude } = initial;
	let selected = 0;
	let markers: Marker[] = [];
	let width = 0;
	let height = 0;
	let radius = 0;
	let drawFrame = 0;
	let motionFrame = 0;
	let pointer: { id: number; x: number; y: number; lon: number; lat: number; moved: boolean } | null = null;

	const render = () => {
		drawFrame = 0;
		if (!width || !height) return;
		const cx = width / 2;
		const cy = height / 2;
		radius = Math.min(width, height) * .425;
		const a = longitude * radians;
		const b = latitude * radians;
		const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
		const project = ([x, y, z]: Vector): ScreenPoint => {
			const horizontal = x * ca - z * sa;
			const depth = x * sa + z * ca;
			return {
				x: cx + radius * horizontal,
				y: cy - radius * (y * cb - depth * sb),
				z: y * sb + depth * cb,
			};
		};

		context.clearRect(0, 0, width, height);
		context.save();
		context.beginPath();
		context.arc(cx, cy, radius, 0, Math.PI * 2);
		context.clip();
		const ocean = context.createRadialGradient(cx - radius * .38, cy - radius * .48, radius * .05, cx, cy, radius * 1.1);
		ocean.addColorStop(0, "#285578");
		ocean.addColorStop(.58, "#173b5b");
		ocean.addColorStop(1, "#091b32");
		context.fillStyle = ocean;
		context.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);

		// Draw only the visible hemisphere, interpolating lines at the horizon.
		const trace = (line: Vector[]) => {
			let previous: ScreenPoint | undefined;
			for (const point of line) {
				const current = project(point);
				if (previous) {
					if (previous.z >= 0 && current.z >= 0) {
						context.lineTo(current.x, current.y);
					} else if ((previous.z >= 0) !== (current.z >= 0)) {
						const t = previous.z / (previous.z - current.z);
						const x = previous.x + (current.x - previous.x) * t;
						const y = previous.y + (current.y - previous.y) * t;
						if (previous.z >= 0) context.lineTo(x, y);
						else { context.moveTo(x, y); context.lineTo(current.x, current.y); }
					} else context.moveTo(current.x, current.y);
				} else context.moveTo(current.x, current.y);
				previous = current;
			}
		};
		context.beginPath();
		for (const line of grid) trace(line);
		context.strokeStyle = "rgba(141, 199, 221, .25)";
		context.lineWidth = .7;
		context.stroke();

		const dotRadius = Math.max(.65, radius / 155);
		context.beginPath();
		for (const dot of dots) {
			const p = project(dot);
			if (p.z <= .015) continue;
			const r = dotRadius * (.55 + .45 * p.z);
			context.moveTo(p.x + r, p.y);
			context.arc(p.x, p.y, r, 0, Math.PI * 2);
		}
		context.fillStyle = "#83c4c1";
		context.fill();
		context.beginPath();
		for (const line of coasts) trace(line);
		context.strokeStyle = "rgba(166, 226, 208, .65)";
		context.lineWidth = .75;
		context.stroke();

		const shade = context.createRadialGradient(cx - radius * .22, cy - radius * .28, radius * .35, cx, cy, radius);
		shade.addColorStop(0, "rgba(6, 18, 37, 0)");
		shade.addColorStop(.8, "rgba(6, 18, 37, .05)");
		shade.addColorStop(1, "rgba(6, 18, 37, .42)");
		context.fillStyle = shade;
		context.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
		context.restore();
		context.beginPath();
		context.arc(cx, cy, radius, 0, Math.PI * 2);
		context.strokeStyle = "rgba(162, 216, 237, .8)";
		context.lineWidth = 1.4;
		context.stroke();

		markers = destinations.map((destination, index) => ({
			...project(vector([destination.longitude, destination.latitude])), index,
		})).filter((point) => point.z > .04);
		const ordered = [...markers.filter((point) => point.index !== selected), ...markers.filter((point) => point.index === selected)];
		for (const point of ordered) {
			const active = point.index === selected;
			context.beginPath();
			context.arc(point.x, point.y, active ? 11 : 7, 0, Math.PI * 2);
			context.fillStyle = active ? "rgba(255, 211, 65, .24)" : "rgba(255, 91, 91, .18)";
			context.fill();
			context.beginPath();
			context.arc(point.x, point.y, active ? 5.5 : 4, 0, Math.PI * 2);
			context.fillStyle = active ? "#ffd341" : "#ff6963";
			context.fill();
			context.strokeStyle = "#fff4d0";
			context.lineWidth = 1.5;
			context.stroke();
		}
		const selectedMarker = markers.find((point) => point.index === selected);
		if (selectedMarker) {
			const destination = destinations[selected];
			const visit = destination.visits[0];
			const subtitle = visit ? [visit.label, visit.cities].filter(Boolean).join(" · ") : "";
			const titleSize = clamp(radius / 12, 11, 16);
			const subtitleSize = clamp(titleSize - 3, 9, 12);
			const labelHeight = subtitle ? titleSize + subtitleSize + 12 : titleSize + 10;
			const labelY = clamp(selectedMarker.y, cy - radius * .48, cy + radius * .48);
			const edgeY = Math.abs(labelY - cy) + labelHeight / 2 + 4;
			const halfChord = Math.sqrt(Math.max(0, radius * radius - edgeY * edgeY));
			const maxWidth = Math.min(radius * 1.32, halfChord * 2 - 8);
			const fit = (value: string, font: string) => {
				context.font = font;
				let result = value;
				while (result.length > 1 && context.measureText(result).width > maxWidth - 14) {
					result = result.replace(/…$/, "").slice(0, -1) + "…";
				}
				return result;
			};
			const titleFont = `700 ${titleSize}px "Space Grotesk", system-ui, sans-serif`;
			const subtitleFont = `600 ${subtitleSize}px system-ui, sans-serif`;
			const labelTitle = fit(destination.name, titleFont);
			const labelSubtitle = subtitle ? fit(subtitle, subtitleFont) : "";
			context.font = titleFont;
			const titleWidth = context.measureText(labelTitle).width;
			context.font = subtitleFont;
			const labelWidth = Math.min(maxWidth, Math.max(titleWidth, context.measureText(labelSubtitle).width) + 14);
			const preferredX = selectedMarker.x < cx
				? selectedMarker.x + 9
				: selectedMarker.x - labelWidth - 9;
			const labelX = clamp(preferredX, cx - halfChord + 3, cx + halfChord - labelWidth - 3);
			const top = labelY - labelHeight / 2;
			const corner = 5;
			context.beginPath();
			context.moveTo(labelX + corner, top);
			context.arcTo(labelX + labelWidth, top, labelX + labelWidth, top + labelHeight, corner);
			context.arcTo(labelX + labelWidth, top + labelHeight, labelX, top + labelHeight, corner);
			context.arcTo(labelX, top + labelHeight, labelX, top, corner);
			context.arcTo(labelX, top, labelX + labelWidth, top, corner);
			context.closePath();
			context.fillStyle = "rgba(8, 24, 43, .94)";
			context.fill();
			context.strokeStyle = "#ffd341";
			context.lineWidth = 1;
			context.stroke();
			context.textAlign = "left";
			context.textBaseline = "top";
			context.font = titleFont;
			context.fillStyle = "#fff5d8";
			context.fillText(labelTitle, labelX + 7, top + 5);
			if (labelSubtitle) {
				context.font = subtitleFont;
				context.fillStyle = "#b6d9e7";
				context.fillText(labelSubtitle, labelX + 7, top + titleSize + 6);
			}
		}
	};

	const requestDraw = () => {
		if (!drawFrame) drawFrame = requestAnimationFrame(render);
	};
	const resize = () => {
		const rect = canvas.getBoundingClientRect();
		width = rect.width;
		height = rect.height;
		const scale = Math.min(window.devicePixelRatio || 1, 2);
		canvas.width = Math.round(width * scale);
		canvas.height = Math.round(height * scale);
		context.setTransform(scale, 0, 0, scale, 0, 0);
		requestDraw();
	};
	const stopMotion = () => {
		if (motionFrame) cancelAnimationFrame(motionFrame);
		motionFrame = 0;
	};
	const orient = (targetLon: number, targetLat: number) => {
		stopMotion();
		const delta = wrap(targetLon - longitude);
		const fromLon = longitude;
		const fromLat = latitude;
		const toLat = clamp(targetLat, -65, 65);
		if (motion.matches) {
			longitude = wrap(targetLon);
			latitude = toLat;
			requestDraw();
			return;
		}
		const start = performance.now();
		const step = (now: number) => {
			const t = clamp((now - start) / 420, 0, 1);
			const ease = 1 - Math.pow(1 - t, 3);
			longitude = wrap(fromLon + delta * ease);
			latitude = fromLat + (toLat - fromLat) * ease;
			requestDraw();
			if (t < 1) motionFrame = requestAnimationFrame(step);
			else motionFrame = 0;
		};
		motionFrame = requestAnimationFrame(step);
	};
	const select = (index: number, focus: boolean) => {
		const destination = destinations[index];
		if (!destination) return;
		selected = index;
		title.textContent = destination.name;
		visitsList.replaceChildren(...destination.visits.map((visit) => {
			const item = document.createElement("li");
			item.textContent = [visit.label, visit.cities].filter(Boolean).join(" · ");
			return item;
		}));
		if (focus) orient(destination.longitude, destination.latitude);
		else requestDraw();
	};
	root.querySelector("[data-globe-reset]")?.addEventListener("click", () => orient(initial.longitude, initial.latitude));
	root.querySelector("[data-globe-left]")?.addEventListener("click", () => orient(longitude - 35, latitude));
	root.querySelector("[data-globe-right]")?.addEventListener("click", () => orient(longitude + 35, latitude));

	canvas.addEventListener("pointerdown", (event) => {
		if (pointer || (event.pointerType === "mouse" && event.button !== 0)) return;
		stopMotion();
		pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, lon: longitude, lat: latitude, moved: false };
		canvas.setPointerCapture(event.pointerId);
	});
	canvas.addEventListener("pointermove", (event) => {
		if (!pointer || pointer.id !== event.pointerId) return;
		const dx = event.clientX - pointer.x;
		const dy = event.clientY - pointer.y;
		if (Math.hypot(dx, dy) > 7) pointer.moved = true;
		if (!pointer.moved) return;
		longitude = wrap(pointer.lon - dx * .4);
		// On touch screens vertical gestures remain available to page scrolling.
		if (event.pointerType !== "touch") latitude = clamp(pointer.lat + dy * .35, -65, 65);
		requestDraw();
	});
	const finish = (event: PointerEvent, cancelled: boolean) => {
		if (!pointer || pointer.id !== event.pointerId) return;
		const tapped = !cancelled && !pointer.moved;
		pointer = null;
		if (!tapped) return;
		const rect = canvas.getBoundingClientRect();
		const x = event.clientX - rect.left;
		const y = event.clientY - rect.top;
		const nearby = markers.map((point) => ({ ...point, distance: Math.hypot(point.x - x, point.y - y) }))
			.filter((point) => point.distance < 18).sort((a, b) => a.distance - b.distance);
		if (nearby.length) {
			// Cycle closely spaced islands when the marker is tapped again.
			const current = nearby.findIndex((point) => point.index === selected);
			select(nearby[(current + 1) % nearby.length].index, false);
		}
	};
	canvas.addEventListener("pointerup", (event) => finish(event, false));
	canvas.addEventListener("pointercancel", (event) => finish(event, true));
	canvas.addEventListener("lostpointercapture", () => { pointer = null; });
	interaction.addEventListener("keydown", (event) => {
		if (event.target !== interaction) return;
		if (event.key === "Enter" || event.key === " ") {
			event.preventDefault();
			const nearest = markers.reduce<Marker | undefined>((best, point) => {
				const distance = (p: Marker) => Math.hypot(p.x - width / 2, p.y - height / 2);
				return !best || distance(point) < distance(best) ? point : best;
			}, undefined);
			if (nearest) select(nearest.index, true);
			return;
		}
		const moves: Record<string, [number, number]> = {
			ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, 15], ArrowDown: [0, -15],
		};
		const move = moves[event.key];
		if (!move) return;
		event.preventDefault();
		orient(longitude + move[0], latitude + move[1]);
	});
	new ResizeObserver(resize).observe(canvas);
	motion.addEventListener("change", () => { if (motion.matches) stopMotion(); });
	resize();
}
