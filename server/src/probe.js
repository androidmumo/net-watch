// 探测实现：icmp / tcp / http / dns，全部零依赖
import { spawn } from 'node:child_process';
import net from 'node:net';
import dns from 'node:dns/promises';
import { round } from './util.js';

const PING_BIN = process.env.PING_BIN || 'ping';

export const PROBE_TYPES = ['icmp', 'tcp', 'http', 'dns'];

function msSince(startNs) {
	return Number(process.hrtime.bigint() - startNs) / 1e6;
}

function probeIcmp(host, timeout) {
	return new Promise((resolve) => {
		const secs = Math.max(1, Math.ceil(timeout / 1000));
		const args = ['-n', '-c', '1', '-W', String(secs)];
		if (host.includes(':')) args.push('-6');
		args.push(host);
		let out = '';
		let settled = false;
		const done = (result) => {
			if (settled) return;
			settled = true;
			clearTimeout(killer);
			resolve(result);
		};
		const child = spawn(PING_BIN, args, { stdio: ['ignore', 'pipe', 'pipe'] });
		const killer = setTimeout(() => {
			try {
				child.kill('SIGKILL');
			} catch {
				/* ignore */
			}
			done({ ok: false, rtt: null, error: '探测超时', detail: out.trim().slice(-120) });
		}, timeout + 400);
		child.stdout.on('data', (d) => (out += d.toString()));
		child.stderr.on('data', (d) => (out += d.toString()));
		child.on('error', (err) => {
			const msg = err.code === 'ENOENT' ? '镜像内缺少 ping 命令' : err.message;
			done({ ok: false, rtt: null, error: msg });
		});
		child.on('close', (code) => {
			// iputils 输出：rtt min/avg/max/mdev = 1.2/1.3/1.5/0.1 ms
			// 单包输出：time=1.23 ms（中文/英文 locale 都一致）
			let rtt = null;
			const statMatch = out.match(/=\s*([\d.]+)\/([\d.]+)\/([\d.]+)/);
			const timeMatch = out.match(/time[=<]\s*([\d.]+)\s*ms/i);
			if (statMatch) rtt = Number.parseFloat(statMatch[2]);
			else if (timeMatch) rtt = Number.parseFloat(timeMatch[1]);
			const ok = code === 0 && (rtt !== null || /\b1 received\b|已接收 1|1 packets received/.test(out));
			done({
				ok,
				rtt: round(rtt, 2),
				error: ok ? null : '无响应（丢包）',
			});
		});
	});
}

function probeTcp(host, port, timeout) {
	return new Promise((resolve) => {
		const start = process.hrtime.bigint();
		const socket = new net.Socket();
		let settled = false;
		const done = (result) => {
			if (settled) return;
			settled = true;
			socket.destroy();
			resolve(result);
		};
		socket.setTimeout(timeout, () => done({ ok: false, rtt: null, error: '连接超时' }));
		socket.once('connect', () => done({ ok: true, rtt: round(msSince(start), 2), error: null }));
		socket.once('error', (err) => done({ ok: false, rtt: null, error: err.code || err.message }));
		try {
			socket.connect(Number(port), host);
		} catch (err) {
			done({ ok: false, rtt: null, error: err.message });
		}
	});
}

function normalizeUrl(host) {
	if (/^https?:\/\//i.test(host)) return host;
	return `http://${host}`;
}

async function probeHttp(host, timeout) {
	const url = normalizeUrl(host);
	const start = process.hrtime.bigint();
	try {
		const res = await fetch(url, {
			method: 'GET',
			redirect: 'follow',
			signal: AbortSignal.timeout(timeout),
			headers: { 'User-Agent': 'net-watch/1.0' },
		});
		const rtt = round(msSince(start), 2);
		// 只要服务器有响应就算连通；5xx 视为异常
		const ok = res.status < 500;
		try {
			await res.arrayBuffer();
		} catch {
			/* ignore */
		}
		return { ok, rtt, error: ok ? null : `HTTP ${res.status}`, detail: `HTTP ${res.status}` };
	} catch (err) {
		const name = err?.name;
		const msg = name === 'TimeoutError' || name === 'AbortError' ? '请求超时' : err?.cause?.code || err.message;
		return { ok: false, rtt: null, error: msg };
	}
}

async function probeDns(host, timeout) {
	const start = process.hrtime.bigint();
	try {
		const result = await Promise.race([
			dns.lookup(host, { all: true }),
			new Promise((_, reject) => setTimeout(() => reject(new Error('解析超时')), timeout)),
		]);
		return { ok: result.length > 0, rtt: round(msSince(start), 2), error: null, detail: result.map((r) => r.address).join(',') };
	} catch (err) {
		return { ok: false, rtt: null, error: err.code || err.message };
	}
}

export async function probe(target, override = {}) {
	const type = target.type || 'icmp';
	const timeout = Number(override.timeout ?? target.timeout ?? 2000);
	const host = String(target.host || '').trim();
	if (!host) return { ok: false, rtt: null, error: '目标地址为空' };
	try {
		switch (type) {
			case 'icmp':
				return await probeIcmp(host, timeout);
			case 'tcp':
				if (!target.port) return { ok: false, rtt: null, error: 'TCP 探测未配置端口' };
				return await probeTcp(host, target.port, timeout);
			case 'http':
				return await probeHttp(host, timeout);
			case 'dns':
				return await probeDns(host, timeout);
			default:
				return { ok: false, rtt: null, error: `未知探测类型：${type}` };
		}
	} catch (err) {
		return { ok: false, rtt: null, error: err.message };
	}
}

export function isValidType(type) {
	return PROBE_TYPES.includes(type);
}
