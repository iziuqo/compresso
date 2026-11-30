import { Component, OnDestroy, signal } from '@angular/core';
import { compress, formatBytes, type CompressResult } from 'compresso.js';

// Signals, so the view updates after `await` without zone.js (Angular's
// default since v21 is zoneless).
@Component({
  selector: 'app-root',
  template: `
    <main style="max-width: 600px; margin: 2rem auto; font-family: system-ui">
      <h1>Compresso — Angular Example</h1>

      <label>
        Choose an image <input type="file" accept="image/*" (change)="handleFile($event)" />
      </label>

      <!-- Announced by screen readers as it changes. -->
      <p role="status">{{ status() }}</p>

      @if (result(); as result) {
        <div style="margin-top: 1rem">
          <div style="background: #f3f4f6; padding: 1rem; border-radius: 8px">
            <p><strong>Original:</strong> {{ formatBytes(result.originalSize) }}</p>
            <p><strong>Optimized:</strong> {{ formatBytes(result.compressedSize) }}</p>
            <p><strong>Reduction:</strong> {{ result.savings }}%</p>
            <p><strong>Dimensions:</strong> {{ result.width }} × {{ result.height }}</p>
          </div>
          <img
            [src]="result.url"
            alt="The optimized image"
            style="max-width: 100%; border-radius: 8px; margin-top: 0.5rem"
          />
        </div>
      }
    </main>
  `,
})
export class AppComponent implements OnDestroy {
  result = signal<CompressResult | null>(null);
  status = signal('');
  formatBytes = formatBytes;

  async handleFile(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;

    this.status.set('Optimizing…');
    try {
      const optimized = await compress(file, {
        quality: 0.8,
        maxWidth: 1920,
        format: 'auto',
        maxSizeMB: 2,
      });
      this.release();
      this.result.set(optimized);
      this.status.set('Done.');
    } catch (error) {
      this.status.set(`Couldn't compress this image: ${(error as Error).message}`);
    }
  }

  // Each result holds an object URL: free the old one when it's replaced or the component goes away.
  private release() {
    const previous = this.result();
    if (previous) URL.revokeObjectURL(previous.url);
  }

  ngOnDestroy() {
    this.release();
  }
}
