// 极简 API 客户端（fetch 封装）
async function request(path, { method = 'GET', body } = {}) {
	const opts = { method, headers: { Accept: 'application/json' } };
	if (body !== undefined) {
		opts.headers['Content-Type'] = 'application/json';
		opts.body = JSON.stringify(body);
	}
	const res = await fetch(path, opts);
	const text = await res.text();
	let data = null;
	try {
		data = text ? JSON.parse(text) : null;
	} catch {
		data = { error: text };
	}
	if (!res.ok) {
		const msg = (data && (data.error || data.message)) || `请求失败（HTTP ${res.status}）`;
		throw new Error(msg);
	}
	return data;
}

export const api = {
	state: () => request('/api/state'),
	health: () => request('/api/health'),

	targets: () => request('/api/targets'),
	createTarget: (payload) => request('/api/targets', { method: 'POST', body: payload }),
	updateTarget: (id, payload) => request(`/api/targets/${id}`, { method: 'PATCH', body: payload }),
	deleteTarget: (id) => request(`/api/targets/${id}`, { method: 'DELETE' }),
	reorderTargets: (ids) => request('/api/targets/reorder', { method: 'POST', body: { ids } }),
	probeTarget: (id) => request(`/api/targets/${id}/probe`, { method: 'POST' }),
	history: (id, range) => request(`/api/targets/${id}/history?range=${encodeURIComponent(range)}`),

	incidents: (params = {}) => {
		const qs = new URLSearchParams(params).toString();
		return request(`/api/incidents${qs ? '?' + qs : ''}`);
	},
	ackIncident: (id) => request(`/api/incidents/${id}/ack`, { method: 'POST' }),
	deleteIncident: (id) => request(`/api/incidents/${id}`, { method: 'DELETE' }),
	clearIncidents: (mode = 'acked') => request('/api/incidents/clear', { method: 'POST', body: { mode } }),

	settings: () => request('/api/settings'),
	saveSettings: (patch) => request('/api/settings', { method: 'PATCH', body: patch }),
	testNotify: () => request('/api/notify/test', { method: 'POST' }),
	notifyLog: () => request('/api/notify/log?limit=30'),
	exportUrl: (params = {}) => `/api/export.csv?${new URLSearchParams(params).toString()}`,
};
