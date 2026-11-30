'use client';

import { useEffect, useState } from 'react';
import { compress, formatBytes } from 'compresso.js';

// App Router client component: compress an image in the browser, then upload
// the result to a route handler (app/api/upload/route.js) instead of the
// original file.
export default function UploadForm() {
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  // Each result holds an object URL: free the old one when it's replaced or the component unmounts.
  useEffect(() => () => result && URL.revokeObjectURL(result.url), [result]);

  async function handleFile(e) {
    const file = e.target.files[0];
    if (!file) return;

    setBusy(true);
    try {
      setStatus('Optimizing…');
      const optimized = await compress(file, {
        quality: 0.8,
        maxWidth: 1920,
        format: 'auto',
        maxSizeMB: 2,
      });
      setResult(optimized);

      setStatus('Uploading…');
      const body = new FormData();
      body.append('file', optimized.file);
      const res = await fetch('/api/upload', { method: 'POST', body });
      if (!res.ok) throw new Error(`the server answered ${res.status}`);
      setStatus('Done.');
    } catch (error) {
      setStatus(`Couldn't compress or upload this image: ${error.message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{ maxWidth: 600, margin: '2rem auto', fontFamily: 'system-ui' }}>
      <h1>Compresso — Next.js App Router Upload</h1>

      <label>
        Choose an image <input type="file" accept="image/*" onChange={handleFile} disabled={busy} />
      </label>

      {/* Announced by screen readers as it changes. */}
      <p role="status">{status}</p>

      {result && (
        <div style={{ marginTop: '1rem' }}>
          <div style={{ background: '#f3f4f6', padding: '1rem', borderRadius: 8 }}>
            <p><strong>Original:</strong> {formatBytes(result.originalSize)}</p>
            <p><strong>Optimized:</strong> {formatBytes(result.compressedSize)}</p>
            <p><strong>Reduction:</strong> {result.savings}%</p>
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
