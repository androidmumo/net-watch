// 存储层：node:sqlite（Node >= 22.5 内置，无需编译原生模块）
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { rid, round, log } from './util.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS targets (
	id           TEXT PRIMARY KEY,
	name         TEXT NOT NULL,
	host         TEXT NOT NULL,
	type         TEXT NOT NULL DEFAULT 'icmp',
	port         INTEGER,
	interval     INTEGER,
	timeout      INTEGER,
	enabled      INTEGER NOT NULL DEFAULT 1,
	sort         INTEGER NOT NULL DEFAULT 0,
	warn_loss    REAL,
	warn_latency REAL,
	note         TEXT,
	created_at   INTEGER NOT NULL,
	updated_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS samples (
	target_id TEXT NOT NULL,
	ts        INTEGER NOT NULL,
	ok        INTEGER NOT NULL,
	rtt       REAL
);
CREATE INDEX IF NOT EXISTS idx_samples_target_ts ON samples(target_id, ts);

CREATE TABLE IF NOT EXISTS agg (
	target_id TEXT NOT NULL,
	ts        INTEGER NOT NULL,
	samples   INTEGER NOT NULL,
	ok        INTEGER NOT NULL,
	min       REAL,
	max       REAL,
	avg       REAL,
	PRIMARY KEY (target_id, ts)
);
CREATE INDEX IF NOT EXISTS idx_agg_target_ts ON agg(target_id, ts);

CREATE TABLE IF NOT EXISTS incidents (
	id          TEXT PRIMARY KEY,
	target_id   TEXT NOT NULL,
	target_name TEXT NOT NULL,
	target_host TEXT NOT NULL,
	kind        TEXT NOT NULL,
	severity    TEXT NOT NULL,
	started_at  INTEGER NOT NULL,
	ended_at    INTEGER,
	ack         INTEGER NOT NULL DEFAULT 0,
	detail      TEXT
);
CREATE INDEX IF NOT EXISTS idx_incidents_target ON incidents(target_id, started_at);
CREATE INDEX IF NOT EXISTS idx_incidents_started ON incidents(started_at);

CREATE TABLE IF NOT EXISTS notify_log (
	id          INTEGER PRIMARY KEY AUTOINCREMENT,
	ts          INTEGER NOT NULL,
	channel     TEXT NOT NULL,
	ok          INTEGER NOT NULL,
	status      TEXT,
	message     TEXT,
	incident_id TEXT,
	event_kind  TEXT
);

CREATE TABLE IF NOT EXISTS meta (
	key   TEXT PRIMARY KEY,
	value TEXT
);
`;

const TARGET_FIELDS = ['name', 'host', 'type', 'port', 'interval', 'timeout', 'enabled', 'sort', 'warn_loss', 'warn_latency', 'note'];

function rowToTarget(row) {
	if (!row) return null;
	return {
		id: row.id,
		name: row.name,
		host: row.host,
		type: row.type,
		port: row.port === null ? null : Number(row.port),
		interval: row.interval === null ? null : Number(row.interval),
		timeout: row.timeout === null ? null : Number(row.timeout),
		enabled: !!row.enabled,
		sort: Number(row.sort),
		warnLoss: row.warn_loss === null ? null : Number(row.warn_loss),
		warnLatency: row.warn_latency === null ? null : Number(row.warn_latency),
		note: row.note || '',
		createdAt: Number(row.created_at),
		updatedAt: Number(row.updated_at),
	};
}

function rowToIncident(row) {
	if (!row) return null;
	let detail = null;
	if (row.detail) {
		try {
			detail = JSON.parse(row.detail);
		} catch {
			detail = null;
		}
	}
	return {
		id: row.id,
		targetId: row.target_id,
		targetName: row.target_name,
		targetHost: row.target_host,
		kind: row.kind,
		severity: row.severity,
		startedAt: Number(row.started_at),
		endedAt: row.ended_at === null ? null : Number(row.ended_at),
		ack: !!row.ack,
		detail,
	};
}

export class Store {
	#stmt = new Map();

	constructor(dataDir) {
		this.dir = dataDir;
		fs.mkdirSync(dataDir, { recursive: true });
		fs.mkdirSync(path.join(dataDir, 'log'), { recursive: true });
		this.file = path.join(dataDir, 'net-watch.db');
		this.db = new DatabaseSync(this.file);
		this.db.exec('PRAGMA journal_mode = WAL;');
		this.db.exec('PRAGMA synchronous = NORMAL;');
		this.db.exec('PRAGMA busy_timeout = 5000;');
		this.db.exec(SCHEMA);
		log(`数据库就绪：${this.file}`);
	}

	#s(sql) {
		let stmt = this.#stmt.get(sql);
		if (!stmt) {
			stmt = this.db.prepare(sql);
			this.#stmt.set(sql, stmt);
		}
		return stmt;
	}

	close() {
		try {
			this.db.close();
		} catch {
			/* ignore */
		}
	}

	// ---------- targets ----------
	listTargets() {
		return this.db.prepare('SELECT * FROM targets ORDER BY sort ASC, created_at ASC').all().map(rowToTarget);
	}

	getTarget(id) {
		return rowToTarget(this.db.prepare('SELECT * FROM targets WHERE id = ?').get(id));
	}

	createTarget(input) {
		const ts = Date.now();
		const nextSort = Number(this.db.prepare('SELECT COALESCE(MAX(sort), -1) + 1 AS s FROM targets').get().s) || 0;
		const target = {
			id: rid('t'),
		name: input.name,
		host: input.host,
		type: input.type || 'icmp',
		port: input.port ?? null,
		interval: input.interval ?? null,
		timeout: input.timeout ?? null,
		enabled: input.enabled === undefined ? true : !!input.enabled,
		sort: input.sort ?? nextSort,
		warnLoss: input.warnLoss ?? null,
		warnLatency: input.warnLatency ?? null,
		note: input.note || '',
		createdAt: ts,
		updatedAt: ts,
	};
		this.db
			.prepare(
				`INSERT INTO targets (id, name, host, type, port, interval, timeout, enabled, sort, warn_loss, warn_latency, note, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.run(
				target.id,
				target.name,
				target.host,
				target.type,
				target.port,
				target.interval,
				target.timeout,
				target.enabled ? 1 : 0,
				target.sort,
				target.warnLoss,
				target.warnLatency,
				target.note,
				ts,
				ts,
			);
		return this.getTarget(target.id);
	}

	updateTarget(id, patch) {
		const current = this.getTarget(id);
		if (!current) return null;
		const merged = { ...current, ...patch, id, updatedAt: Date.now() };
		const byDb = {
			name: merged.name,
			host: merged.host,
			type: merged.type,
			port: merged.port ?? null,
			interval: merged.interval ?? null,
			timeout: merged.timeout ?? null,
			enabled: merged.enabled ? 1 : 0,
			sort: merged.sort,
			warn_loss: merged.warnLoss ?? null,
			warn_latency: merged.warnLatency ?? null,
			note: merged.note || '',
			updated_at: merged.updatedAt,
		};
		this.db
			.prepare(
				`UPDATE targets SET name=?, host=?, type=?, port=?, interval=?, timeout=?, enabled=?, sort=?, warn_loss=?, warn_latency=?, note=?, updated_at=? WHERE id=?`,
			)
			.run(
				byDb.name,
				byDb.host,
				byDb.type,
				byDb.port,
				byDb.interval,
				byDb.timeout,
				byDb.enabled,
				byDb.sort,
				byDb.warn_loss,
				byDb.warn_latency,
				byDb.note,
				byDb.updated_at,
				id,
			);
		return this.getTarget(id);
	}

	deleteTarget(id) {
		this.db.prepare('DELETE FROM targets WHERE id = ?').run(id);
		this.db.prepare('DELETE FROM samples WHERE target_id = ?').run(id);
		this.db.prepare('DELETE FROM agg WHERE target_id = ?').run(id);
		// 历史事件保留（名字/地址已冗余存储）
	}

	reorder(ids) {
		const stmt = this.db.prepare('UPDATE targets SET sort = ? WHERE id = ?');
		ids.forEach((id, idx) => stmt.run(idx, id));
	}

	// ---------- samples / aggregates ----------
	insertSample(targetId, ts, ok, rtt) {
		this.#s('INSERT INTO samples (target_id, ts, ok, rtt) VALUES (?, ?, ?, ?)').run(targetId, ts, ok ? 1 : 0, rtt ?? null);
	}

	samplesBetween(targetId, fromTs, toTs) {
		return this.db
			.prepare('SELECT ts, ok, rtt FROM samples WHERE target_id = ? AND ts >= ? AND ts <= ? ORDER BY ts ASC')
			.all(targetId, fromTs, toTs)
			.map((r) => ({ ts: Number(r.ts), ok: !!r.ok, rtt: r.rtt === null ? null : Number(r.rtt) }));
	}

	// 把 [fromTs, toTs) 内的原始样本聚合成 1 分钟粒度的行（只写缺失的分钟）
	aggregateMinutes(targetId, fromTs, toTs, bucketMs = 60000) {
		const rows = this.db
			.prepare(
				`SELECT CAST(ts / ? AS INTEGER) AS b, COUNT(*) AS c, SUM(ok) AS o,
				        MIN(CASE WHEN ok = 1 THEN rtt END) AS mn, MAX(CASE WHEN ok = 1 THEN rtt END) AS mx,
				        AVG(CASE WHEN ok = 1 THEN rtt END) AS av
				 FROM samples WHERE target_id = ? AND ts >= ? AND ts < ? GROUP BY b`,
			)
			.all(bucketMs, targetId, fromTs, toTs);
		const ins = this.db.prepare('INSERT OR REPLACE INTO agg (target_id, ts, samples, ok, min, max, avg) VALUES (?, ?, ?, ?, ?, ?, ?)');
		for (const r of rows) {
			ins.run(targetId, Number(r.b) * bucketMs, Number(r.c), Number(r.o), round(r.mn), round(r.mx), round(r.av));
		}
		return rows.length;
	}

	lastAggTs(targetId) {
		const row = this.db.prepare('SELECT MAX(ts) AS t FROM agg WHERE target_id = ?').get(targetId);
		return row && row.t !== null ? Number(row.t) : null;
	}

	// 聚合表按任意桶宽合并
	aggBuckets(targetId, fromTs, toTs, bucketSec = 60) {
		const bucketMs = bucketSec * 1000;
		return this.db
			.prepare(
				`SELECT CAST(ts / ? AS INTEGER) * ? AS b,
				        SUM(samples) AS c, SUM(ok) AS o, MIN(min) AS mn, MAX(max) AS mx,
				        CASE WHEN SUM(ok) > 0 THEN SUM(avg * ok) / SUM(ok) END AS av
				 FROM agg WHERE target_id = ? AND ts >= ? AND ts <= ? GROUP BY CAST(ts / ? AS INTEGER)
				 ORDER BY b ASC`,
			)
			.all(bucketMs, bucketMs, targetId, fromTs, toTs, bucketMs)
			.map((r) => ({
				ts: Number(r.b),
				samples: Number(r.c),
				ok: Number(r.o),
				min: round(r.mn),
				max: round(r.mx),
				avg: round(r.av),
				loss: r.c ? round((Number(r.c) - Number(r.o)) / Number(r.c) * 100, 1) : 0,
			}));
	}

	aggSummary(targetId, fromTs) {
		const row = this.db
			.prepare(
				`SELECT SUM(samples) AS c, SUM(ok) AS o, MIN(min) AS mn, MAX(max) AS mx,
				        CASE WHEN SUM(ok) > 0 THEN SUM(avg * ok) / SUM(ok) END AS av
				 FROM agg WHERE target_id = ? AND ts >= ?`,
			)
			.get(targetId, fromTs);
		if (!row || !row.c) return null;
		const c = Number(row.c);
		const o = Number(row.o);
		return {
			samples: c,
			ok: o,
			min: round(row.mn),
			max: round(row.mx),
			avg: round(row.av),
			loss: round((c - o) / c * 100, 1),
		};
	}

	deleteSamplesBefore(ts) {
		return Number(this.db.prepare('DELETE FROM samples WHERE ts < ?').run(ts).changes || 0);
	}

	deleteAggBefore(ts) {
		return Number(this.db.prepare('DELETE FROM agg WHERE ts < ?').run(ts).changes || 0);
	}

	// ---------- incidents ----------
	openIncident({ targetId, targetName, targetHost, kind, severity, startedAt, detail }) {
		const id = rid('inc');
		this.db
			.prepare(
				`INSERT INTO incidents (id, target_id, target_name, target_host, kind, severity, started_at, detail)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.run(id, targetId, targetName, targetHost, kind, severity, startedAt, JSON.stringify(detail ?? null));
		return this.getIncident(id);
	}

	getIncident(id) {
		return rowToIncident(this.db.prepare('SELECT * FROM incidents WHERE id = ?').get(id));
	}

	closeIncident(id, endedAt, detail) {
		const inc = this.getIncident(id);
		if (!inc) return null;
		const merged = detail === undefined ? inc.detail : { ...(inc.detail || {}), ...detail };
		this.db.prepare('UPDATE incidents SET ended_at = ?, detail = ? WHERE id = ?').run(endedAt, JSON.stringify(merged ?? null), id);
		return this.getIncident(id);
	}

	listIncidents({ limit = 50, targetId = null, onlyOpen = false, ackFilter = null, fromTs = 0 } = {}) {
		const where = [];
		const args = [];
		if (targetId) {
			where.push('target_id = ?');
			args.push(targetId);
		}
		if (onlyOpen) where.push('ended_at IS NULL');
		if (ackFilter === true) where.push('ack = 1');
		if (ackFilter === false) where.push('ack = 0');
		if (fromTs) {
			where.push('started_at >= ?');
			args.push(fromTs);
		}
		const sql = `SELECT * FROM incidents ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY started_at DESC LIMIT ?`;
		return this.db.prepare(sql).all(...args, Math.min(Math.max(limit, 1), 500)).map(rowToIncident);
	}

	countIncidents({ fromTs = 0, onlyOpen = false, ackFilter = null } = {}) {
		const where = [];
		const args = [];
		if (fromTs) {
			where.push('started_at >= ?');
			args.push(fromTs);
		}
		if (onlyOpen) where.push('ended_at IS NULL');
		if (ackFilter === true) where.push('ack = 1');
		if (ackFilter === false) where.push('ack = 0');
		const row = this.db.prepare(`SELECT COUNT(*) AS c FROM incidents ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`).get(...args);
		return Number(row.c);
	}

	ackIncident(id) {
		this.db.prepare('UPDATE incidents SET ack = 1 WHERE id = ?').run(id);
		return this.getIncident(id);
	}

	// 目标被删除后，它名下还没结束的事件永远不会再恢复 → 直接以 closedBy 关掉
	closeOrphanIncidents(ts) {
		return Number(
			this.db
				.prepare('UPDATE incidents SET ended_at = ? WHERE ended_at IS NULL AND target_id NOT IN (SELECT id FROM targets)')
				.run(ts).changes || 0,
		);
	}

	// 彻底删掉一条事件（前端「删除」按钮用）
	deleteIncident(id) {
		return Number(this.db.prepare('DELETE FROM incidents WHERE id = ?').run(id).changes || 0);
	}

	// 批量清理：mode = acked(只删已确认) | closed(只删已恢复) | all(全删)
	clearIncidents({ mode = 'acked' } = {}) {
		const where = { acked: 'ack = 1', closed: 'ended_at IS NOT NULL', all: '1 = 1' }[mode];
		if (!where) return 0;
		return Number(this.db.prepare(`DELETE FROM incidents WHERE ${where}`).run().changes || 0);
	}

	deleteIncidentsBefore(ts) {
		return Number(this.db.prepare('DELETE FROM incidents WHERE started_at < ?').run(ts).changes || 0);
	}

	lastIncidentFor(targetId) {
		return rowToIncident(this.db.prepare('SELECT * FROM incidents WHERE target_id = ? ORDER BY started_at DESC LIMIT 1').get(targetId));
	}

	// ---------- notify log ----------
	logNotify({ ts, channel, ok, status, message, incidentId, kind }) {
		this.db
			.prepare('INSERT INTO notify_log (ts, channel, ok, status, message, incident_id, event_kind) VALUES (?, ?, ?, ?, ?, ?, ?)')
			.run(ts, channel, ok ? 1 : 0, String(status ?? ''), String(message ?? '').slice(0, 500), incidentId ?? null, kind ?? null);
	}

	listNotifyLog(limit = 30) {
		return this.db
			.prepare('SELECT * FROM notify_log ORDER BY ts DESC LIMIT ?')
			.all(Math.min(Math.max(limit, 1), 200))
			.map((r) => ({
				id: Number(r.id),
				ts: Number(r.ts),
				channel: r.channel,
				ok: !!r.ok,
				status: r.status,
				message: r.message,
				incidentId: r.incident_id,
				kind: r.event_kind,
			}));
	}

	deleteNotifyLogBefore(ts) {
		return Number(this.db.prepare('DELETE FROM notify_log WHERE ts < ?').run(ts).changes || 0);
	}

	// ---------- meta / stats ----------
	meta(key, value) {
		if (value === undefined) {
			const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
			return row ? row.value : null;
		}
		this.db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, String(value));
		return value;
	}

	stats() {
		const counts = {};
		for (const t of ['targets', 'samples', 'agg', 'incidents']) {
			counts[t] = Number(this.db.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get().c);
		}
		let dbBytes = 0;
		for (const suffix of ['', '-wal', '-shm']) {
			try {
				dbBytes += fs.statSync(this.file + suffix).size;
			} catch {
				/* ignore */
			}
		}
		return { counts, dbBytes };
	}
}
