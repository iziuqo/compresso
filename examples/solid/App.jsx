import { createSignal, onCleanup, Show } from 'solid-js';
import { compress, formatBytes } from 'compresso.js';

export default function App() {
  const [result, setResult] = createSignal(null);
  const [status, setStatus] = createSignal('');

  // Each result holds an object URL: free the old one when it's replaced or the component is disposed.
  const release = () => result() && URL.revokeObjectURL(result().url);
  onCleanup(release);

  async function handleFile(e) {
    const file = e.target.files[0];
    if (!file) return;

    setStatus('Optimizing…');
    try {
      const optimized = await compress(file, {
        quality: 0.8,
        maxWidth: 1920,
        format: 'auto',
        maxSizeMB: 2,
      });
      release();
      setResult(optimized);
      setStatus('Done.');
    } catch (error) {
      setStatus(`Couldn't compress this image: ${error.message}`);
    }
  }

  return (
    <main style={{ 'max-width': '600px', margin: '2rem auto', 'font-family': 'system-ui' }}>
      <h1>Compresso — Solid Example</h1>

      <label>
        Choose an image <input type="file" accept="image/*" onChange={handleFile} />
      </label>

      {/* Announced by screen readers as it changes. */}
      <p role="status">{status()}</p>

      <Show when={result()} keyed>
        {(res) => (
          <div style={{ 'margin-top': '1rem' }}>
            <div style={{ background: '#f3f4f6', padding: '1rem', 'border-radius': '8px' }}>
              <p><strong>Original:</strong> {formatBytes(res.originalSize)}</p>
              <p><strong>Optimized:</strong> {formatBytes(res.compressedSize)}</p>
              <p><strong>Reduction:</strong> {res.savings}%</p>
              <p><strong>Dimensions:</strong> {res.width} × {res.height}</p>
            </div>
            <img
              src={res.url}
              alt="The optimized image"
              style={{ 'max-width': '100%', 'border-radius': '8px', 'margin-top': '0.5rem' }}
            />
          </div>
        )}
      </Show>
    </main>
  );
}
