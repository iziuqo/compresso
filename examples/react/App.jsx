import { useEffect, useState } from 'react';
import { compress, formatBytes } from 'compresso.js';

export default function App() {
  const [result, setResult] = useState(null);
  const [status, setStatus] = useState('');

  // Each result holds an object URL: free the old one when it's replaced or the component unmounts.
  useEffect(() => () => result && URL.revokeObjectURL(result.url), [result]);

  async function handleFile(e) {
    const file = e.target.files[0];
    if (!file) return;

    setStatus('Optimizing…');
    try {
      setResult(await compress(file, {
        quality: 0.8,
        maxWidth: 1920,
        format: 'auto',
        maxSizeMB: 2,
      }));
      setStatus('Done.');
    } catch (error) {
      setStatus(`Couldn't compress this image: ${error.message}`);
    }
  }

  return (
    <main style={{ maxWidth: 600, margin: '2rem auto', fontFamily: 'system-ui' }}>
      <h1>Compresso — React Example</h1>

      <label>
        Choose an image <input type="file" accept="image/*" onChange={handleFile} />
      </label>

      {/* Announced by screen readers as it changes. */}
      <p role="status">{status}</p>

      {result && (
        <div style={{ marginTop: '1rem' }}>
          <div style={{ background: '#f3f4f6', padding: '1rem', borderRadius: 8 }}>
            <p><strong>Original:</strong> {formatBytes(result.originalSize)}</p>
            <p><strong>Optimized:</strong> {formatBytes(result.compressedSize)}</p>
            <p><strong>Reduction:</strong> {result.savings}%</p>
            <p><strong>Dimensions:</strong> {result.width} × {result.height}</p>
          </div>
          <img
            src={result.url}
            alt="The optimized image"
            style={{ maxWidth: '100%', borderRadius: 8, marginTop: '0.5rem' }}
          />
        </div>
      )}
    </main>
  );
}
