// HTTP API + 静态资源服务（零依赖，node:http 实现）
import fs from 'node:fs';
import path from 'node:path';
import { isValidType, PROBE_TYPES } from './probe.js';
import { int, isoLocal, log, logErr, num } from './util.js';

const MIME = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.ico': 'image/x-icon',
	'.woff2': 'font/woff2',
	'.map': 'application/json; charset=utf-8',
};

function sendJson(res, status, data) {
	const body = JSON.stringify(data);
	res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
	res.end(body);
}

function readBody(req, limit = 512 * 1024) {
	return new Promise((resolve, reject) => {
		let size = 0;
		const chunks = [];
		req.on('data', (c) => {
			size += c.length;
			if (size > limit) {
				reject(new Error('请求体过大'));
				req.destroy();
				return;
			}
			chunks.push(c);
		});
		req.on('end', () => {
			if (!chunks.length) return resolve({});
			try {
				resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
			} catch {
				reject(new Error('请求体不是合法 JSON'));
			}
		});
		req.on('error', reject);
	});
}

// ---------- 目标校验 ----------
function cleanTarget(input = {}, partial = false) {
	const errors = [];
	const out = {};
	const has = (k) => Object.prototype.hasOwnProperty.call(input, k);

	if (has('name') || !partial) {
		const name = String(input.name ?? '').trim();
		if (!name) errors.push('名称不能为空');
		else if (name.length > 40) errors.push('名称最多 40 字');
		else out.name = name;
	}
	if (has('host') || !partial) {
		const host = String(input.host ?? '').trim();
		if (!host) errors.push('目标地址不能为空');
		else if (host.length > 255) errors.push('目标地址太长');
		else out.host = host;
	}
	if (has('type')) {
		if (!isValidType(input.type)) errors.push(`探测类型只能是 ${PROBE_TYPES.join('/')}`);
		else out.type = input.type;
	} else if (!partial) {
		out.type = 'icmp';
	}
	if (has('port')) {
		if (input.port === null || input.port === '' || input.port === undefined) out.port = null;
		else {
			const p = int(input.port, { min: 1, max: 65535, def: 0 });
			if (!p) errors.push('端口范围 1-65535');
			else out.port = p;
		}
	}
	if (out.type === 'tcp' && has('type') && !out.port && !has('port')) {
		// 切换到 tcp 但没带端口时给出提示（后续项可能已存在端口）
		if (!input.port) errors.push('TCP 探测需要指定端口');
	}
	if (has('interval')) out.interval = input.interval === null || input.interval === '' ? null : int(input.interval, { min: 500, max: 600000, def: 0 }) || null;
	if (has('timeout')) out.timeout = input.timeout === null || input.timeout === '' ? null : int(input.timeout, { min: 200, max: 30000, def: 0 }) || null;
	if (has('enabled')) out.enabled = !!input.enabled;
	if (has('warnLoss')) out.warnLoss = input.warnLoss === null || input.warnLoss === '' ? null : num(input.warnLoss, { min: 1, max: 100, def: 0 }) || null;
	if (has('warnLatency')) out.warnLatency = input.warnLatency === null || input.warnLatency === '' ? null : num(input.warnLatency, { min: 0, max: 10000, def: 0 });
	if (has('note')) out.note = String(input.note ?? '').slice(0, 200);
	if (has('sort')) out.sort = int(input.sort, { min: 0, max: 9999, def: 0 });

	return { errors, value: out };
}

function csvEscape(v) {
	const s = String(v ?? '');
	return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function createServer({ monitor, store, settings, version, publicDir }) {
	const routes = [];
	const on = (method, pattern, handler) => routes.push({ method, pattern, handler });

	// ---------- API ----------
	on('GET', '/api/health', () => ({
		status: 'ok',
		version,
		time: Date.now(),
		uptimeSec: Math.round((Date.now() - monitor.startedAt) / 1000),
		targets: monitor.targets.length,
		db: store.stats(),
	}));

	on('GET', '/api/state', () => ({ ...monitor.state(), config: settings.public() }));

	on('GET', '/api/targets', () => store.listTargets());

	on('POST', '/api/targets', async (req, res, params, body) => {
		const { errors, value } = cleanTarget(body, false);
		if (errors.length) return sendJson(res, 400, { error: errors.join('；') });
		if (value.enabled === undefined) value.enabled = true;
		const target = store.createTarget(value);
		monitor.afterTargetChange();
		log(`新增目标 ${target.name}(${target.host})`);
		return sendJson(res, 201, target);
	});

	on('PATCH', '/api/targets/:id', async (req, res, params, body) => {
		const current = store.getTarget(params.id);
		if (!current) return sendJson(res, 404, { error: '目标不存在' });
		const { errors, value } = cleanTarget(body, true);
		if (errors.length) return sendJson(res, 400, { error: errors.join('；') });
		if (value.type === 'tcp' && !(value.port ?? current.port)) return sendJson(res, 400, { error: 'TCP 探测需要指定端口' });
		const target = store.updateTarget(params.id, value);
		monitor.afterTargetChange();
		log(`更新目标 ${target.name}(${target.host})`);
		return sendJson(res, 200, target);
	});

	on('DELETE', '/api/targets/:id', async (req, res, params) => {
		const target = store.getTarget(params.id);
		if (!target) return sendJson(res, 404, { error: '目标不存在' });
		store.deleteTarget(params.id);
		monitor.afterTargetChange();
		log(`删除目标 ${target.name}(${target.host})`);
		return sendJson(res, 200, { ok: true });
	});

	on('POST', '/api/targets/reorder', async (req, res, params, body) => {
		const ids = Array.isArray(body.ids) ? body.ids.filter((x) => typeof x === 'string') : [];
		if (!ids.length) return sendJson(res, 400, { error: 'ids 不能为空' });
		store.reorder(ids);
		monitor.afterTargetChange();
		return sendJson(res, 200, store.listTargets());
	});

	on('POST', '/api/targets/:id/probe', async (req, res, params) => {
		if (!store.getTarget(params.id)) return sendJson(res, 404, { error: '目标不存在' });
		const result = await monitor.probeNow(params.id);
		return sendJson(res, 200, result);
	});

	on('GET', '/api/targets/:id/history', (req, res, params, body, url) => {
		if (!store.getTarget(params.id)) return sendJson(res, 404, { error: '目标不存在' });
		const range = url.searchParams.get('range') || '1h';
		return sendJson(res, 200, monitor.history(params.id, range));
	});

	on('GET', '/api/incidents', (req, res, params, body, url) => {
		const limit = int(url.searchParams.get('limit'), { min: 1, max: 500, def: 50 });
		const targetId = url.searchParams.get('targetId') || null;
		const status = url.searchParams.get('status') || 'all'; // all | open | acked
		const range = url.searchParams.get('range') || 'all'; // all | 24h | 7d | 30d
		const rangeMs = { '24h': 86400000, '7d': 7 * 86400000, '30d': 30 * 86400000 }[range] || 0;
		const incidents = store.listIncidents({
			limit,
			targetId,
			onlyOpen: status === 'open',
			ackFilter: status === 'acked' ? true : status === 'unacked' ? false : null,
			fromTs: rangeMs ? Date.now() - rangeMs : 0,
		});
		return sendJson(res, 200, {
			incidents,
			count: incidents.length,
			open: store.countIncidents({ onlyOpen: true }),
			unacked: store.countIncidents({ onlyOpen: true, ackFilter: false }),
		});
	});

	on('POST', '/api/incidents/:id/ack', async (req, res, params) => {
		const inc = store.getIncident(params.id);
		if (!inc) return sendJson(res, 404, { error: '事件不存在' });
		return sendJson(res, 200, store.ackIncident(params.id));
	});

	// 彻底删除一条事件
	on('DELETE', '/api/incidents/:id', async (req, res, params) => {
		const inc = store.getIncident(params.id);
		if (!inc) return sendJson(res, 404, { error: '事件不存在' });
		const removed = store.deleteIncident(params.id);
		monitor.afterIncidentsPurge();
		log(`删除事件 ${inc.targetName}(${inc.kind})`);
		return sendJson(res, 200, { ok: true, removed });
	});

	// 批量清理：mode = acked(默认，只删已确认) | closed(只删已恢复) | all(全删)
	on('POST', '/api/incidents/clear', async (req, res, params, body) => {
		const mode = String(body?.mode || 'acked');
		if (!['acked', 'closed', 'all'].includes(mode)) return sendJson(res, 400, { error: 'mode 只能是 acked / closed / all' });
		const removed = store.clearIncidents({ mode });
		monitor.afterIncidentsPurge();
		log(`清理事件：mode=${mode}，删除 ${removed} 条`);
		return sendJson(res, 200, { ok: true, mode, removed });
	});

	on('GET', '/api/settings', () => settings.masked());

	on('PATCH', '/api/settings', async (req, res, params, body) => {
		settings.save(body || {});
		monitor.afterTargetChange();
		return sendJson(res, 200, settings.masked());
	});

	on('GET', '/api/notify/log', (req, res, params, body, url) => {
		const limit = int(url.searchParams.get('limit'), { min: 1, max: 200, def: 30 });
		return sendJson(res, 200, store.listNotifyLog(limit));
	});

	on('POST', '/api/notify/test', async () => {
		const results = await monitor.sendTestAlert();
		return { results };
	});

	on('GET', '/api/export.csv', (req, res, params, body, url) => {
		const targetId = url.searchParams.get('targetId');
		const range = url.searchParams.get('range') || '24h';
		const targets = targetId ? [store.getTarget(targetId)].filter(Boolean) : store.listTargets();
		const lines = ['目标,地址,类型,时间,平均延迟(ms),最小(ms),最大(ms),丢包率(%),样本数'];
		for (const t of targets) {
			const hist = monitor.history(t.id, range);
			for (const p of hist.points) {
				lines.push([t.name, t.host, t.type, isoLocal(p.t), p.avg ?? '', p.min ?? '', p.max ?? '', p.loss ?? '', p.samples ?? ''].map(csvEscape).join(','));
			}
		}
		res.writeHead(200, {
			'Content-Type': 'text/csv; charset=utf-8',
			'Content-Disposition': `attachment; filename="net-watch-${range}-${Date.now()}.csv"`,
		});
		res.end('\uFEFF' + lines.join('\n'));
	});

	// ---------- 静态资源 ----------
	function serveStatic(req, res, url) {
		if (!publicDir || !fs.existsSync(publicDir)) {
			res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
			res.end('前端资源缺失：先执行客户端构建（server/public）');
			return;
		}
		let pathname = decodeURIComponent(url.pathname);
		if (pathname === '/') pathname = '/index.html';
		const filePath = path.join(publicDir, path.normalize(pathname).replace(/^(\.\.[/\\])+/, ''));
		if (!filePath.startsWith(publicDir)) {
			res.writeHead(403).end();
			return;
		}
		if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
			const ext = path.extname(filePath).toLowerCase();
			const immutable = pathname.startsWith('/assets/');
			res.writeHead(200, {
				'Content-Type': MIME[ext] || 'application/octet-stream',
				'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
			});
			fs.createReadStream(filePath).pipe(res);
			return;
		}
		// SPA 回退
		const indexFile = path.join(publicDir, 'index.html');
		res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
		fs.createReadStream(indexFile).pipe(res);
	}

	async function handle(req, res) {
		const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
		const pathname = url.pathname;

		if (!pathname.startsWith('/api/')) return serveStatic(req, res, url);

		for (const route of routes) {
			if (route.method !== req.method) continue;
			const params = matchPattern(route.pattern, pathname);
			if (!params) continue;
			let body = {};
			if (req.method !== 'GET') {
				try {
					body = await readBody(req);
				} catch (err) {
					return sendJson(res, 400, { error: err.message });
				}
			}
			try {
				const result = await route.handler(req, res, params, body, url);
				if (result !== undefined && !res.headersSent) sendJson(res, 200, result);
			} catch (err) {
				logErr(`API 异常 ${req.method} ${pathname}：`, err.stack || err.message);
				if (!res.headersSent) sendJson(res, 500, { error: err.message || '服务内部错误' });
			}
			return;
		}
		sendJson(res, 404, { error: '接口不存在' });
	}

	return { handle };
}

function matchPattern(pattern, pathname) {
	const patternParts = pattern.split('/').filter(Boolean);
	const pathParts = pathname.split('/').filter(Boolean);
	if (patternParts.length !== pathParts.length) return null;
	const params = {};
	for (let i = 0; i < patternParts.length; i++) {
		const p = patternParts[i];
		if (p.startsWith(':')) params[p.slice(1)] = decodeURIComponent(pathParts[i]);
		else if (p !== pathParts[i]) return null;
	}
	return params;
}
