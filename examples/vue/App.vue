<script setup>
import { onUnmounted, ref } from 'vue';
import { compress, formatBytes } from 'compresso.js';

const result = ref(null);
const status = ref('');

// Each result holds an object URL: free the old one when it's replaced or the component unmounts.
const release = () => result.value && URL.revokeObjectURL(result.value.url);
onUnmounted(release);

async function handleFile(e) {
  const file = e.target.files[0];
  if (!file) return;

  status.value = 'Optimizing…';
  try {
    const optimized = await compress(file, {
      quality: 0.8,
      maxWidth: 1920,
      format: 'auto',
      maxSizeMB: 2,
    });
    release();
    result.value = optimized;
    status.value = 'Done.';
  } catch (error) {
    status.value = `Couldn't compress this image: ${error.message}`;
  }
}
</script>

<template>
  <main style="max-width: 600px; margin: 2rem auto; font-family: system-ui">
    <h1>Compresso — Vue Example</h1>

    <label>
      Choose an image <input type="file" accept="image/*" @change="handleFile" />
    </label>

    <!-- Announced by screen readers as it changes. -->
    <p role="status">{{ status }}</p>

    <div v-if="result" style="margin-top: 1rem">
      <div style="background: #f3f4f6; padding: 1rem; border-radius: 8px">
        <p><strong>Original:</strong> {{ formatBytes(result.originalSize) }}</p>
        <p><strong>Optimized:</strong> {{ formatBytes(result.compressedSize) }}</p>
        <p><strong>Reduction:</strong> {{ result.savings }}%</p>
        <p><strong>Dimensions:</strong> {{ result.width }} × {{ result.height }}</p>
      </div>
      <img
        :src="result.url"
        alt="The optimized image"
        style="max-width: 100%; border-radius: 8px; margin-top: 0.5rem"
      />
    </div>
  </main>
</template>
