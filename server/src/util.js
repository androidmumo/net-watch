// 通用小工具（无第三方依赖）
const TZ = process.env.TZ || 'Asia/Shanghai';

export function nowMs() {
	return Date.now();
}

export function rid(prefix = 'id') {
	return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function isPlainObject(v) {
	return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function deepMerge(base, patch) {
	if (!isPlainObject(base) || !isPlainObject(patch)) return patch === undefined ? base : patch;
	const out = { ...base };
	for (const [k, v] of Object.entries(patch)) {
		if (v === undefined) continue;
		out[k] = isPlainObject(v) && isPlainObject(base[k]) ? deepMerge(base[k], v) : v;
	}
	return out;
}

// 数字清洗：非法值退回默认值，并夹到区间内
export function num(v, { min = -Infinity, max = Infinity, def = 0 } = {}) {
	const n = typeof v === 'number' ? v : Number.parseFloat(v);
	if (!Number.isFinite(n)) return def;
	return Math.min(max, Math.max(min, n));
}

export function int(v, opts = {}) {
	return Math.round(num(v, opts));
}

export function round(v, digits = 2) {
	if (v === null || v === undefined) return null;
	const n = Number(v);
	if (!Number.isFinite(n)) return null;
	const f = 10 ** digits;
	return Math.round(n * f) / f;
}

const pad = (n) => String(n).padStart(2, '0');

// 本地时间（容器内 TZ 环境变量生效）
export function isoLocal(ts = Date.now()) {
	const d = new Date(ts);
	const opts = { timeZone: TZ, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' };
	const parts = new Intl.DateTimeFormat('en-CA', opts).formatToParts(d).reduce((a, p) => (a[p.type] = p.value, a), {});
	return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

export function localDayKey(ts = Date.now()) {
	return isoLocal(ts).slice(0, 10);
}

export function logTime() {
	return isoLocal(Date.now()).slice(11);
}

export function log(...args) {
	console.log(`[${logTime()}]`, ...args);
}

export function logErr(...args) {
	console.error(`[${logTime()}]`, ...args);
}
