// NetWatch 服务入口
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Settings } from './src/settings.js';
import { Store } from './src/store.js';
import { Notifier } from './src/notifier.js';
import { Monitor } from './src/monitor.js';
import { createServer } from './src/api.js';
import { int, log, logErr } from './src/util.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VERSION = process.env.APP_VERSION || 'dev';
const PORT = int(process.env.PORT || 8000, { min: 1, max: 65535, def: 8000 });
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = process.env.PUBLIC_DIR || path.join(__dirname, 'public');

log('======================================');
log(` NetWatch ${VERSION} 启动中`);
log(` 数据目录：${DATA_DIR}`);
log(` 前端目录：${PUBLIC_DIR}`);
log('======================================');

const settings = new Settings(DATA_DIR);
const store = new Store(DATA_DIR);
const notifier = new Notifier({ settings, store });
const monitor = new Monitor({ store, settings, notifier, version: VERSION });

const app = createServer({ monitor, store, settings, version: VERSION, publicDir: PUBLIC_DIR });

const server = http.createServer((req, res) => {
	app.handle(req, res).catch((err) => {
		logErr('请求处理失败：', err.message);
		if (!res.headersSent) {
			res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
			res.end(JSON.stringify({ error: '服务内部错误' }));
		}
	});
});

server.on('clientError', (err, socket) => {
	if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
	void err;
});

server.listen(PORT, HOST, () => {
	log(`HTTP 服务已监听 http://${HOST}:${PORT}`);
	monitor.start();
	const notify = settings.get().notify;
	const channels = [];
	if (notify.hermes?.enabled && notify.hermes?.url && notify.hermes?.secret) channels.push('Hermes webhook');
	if (notify.telegram?.enabled && notify.telegram?.botToken) channels.push('Telegram');
	if (notify.generic?.enabled && notify.generic?.url) channels.push('通用 webhook');
	log(`通知通道：${channels.length ? channels.join('、') : '未配置（告警只记录在事件列表）'}`);
});

let shuttingDown = false;
function shutdown(signal) {
	if (shuttingDown) return;
	shuttingDown = true;
	log(`收到 ${signal}，正在停止…`);
	monitor.stop();
	server.close(() => {
		store.close();
		log('已退出');
		process.exit(0);
	});
	setTimeout(() => {
		store.close();
		process.exit(0);
	}, 3000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (err) => logErr('未处理的 Promise 拒绝：', err?.message || err));
process.on('uncaughtException', (err) => logErr('未捕获异常：', err?.stack || err));
