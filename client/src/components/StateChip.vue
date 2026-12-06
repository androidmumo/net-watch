<script setup>
import { computed } from 'vue';
import { stateLabel } from '../format';

const props = defineProps({
	state: { type: String, default: 'unknown' },
	dense: { type: Boolean, default: false },
});

const label = computed(() => stateLabel(props.state));
</script>

<template>
	<span class="chip" :class="[state === 'disabled' ? 'idle' : state, { dense }]">
		<span class="state-dot" :class="state === 'disabled' ? '' : state"></span>
		{{ label }}
	</span>
</template>

<style scoped>
.chip.dense {
	padding: 2px 7px;
	font-size: 11px;
}
</style>
