import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// 构建产物直接落到 server/public，由 Node 服务统一托管
export default defineConfig({
	plugins: [vue()],
	build: {
		outDir: '../server/public',
		emptyOutDir: true,
		chunkSizeWarningLimit: 1200,
	},
	server: {
		port: 5174,
		proxy: {
			'/api': 'http://localhost:8123',
		},
	},
});
