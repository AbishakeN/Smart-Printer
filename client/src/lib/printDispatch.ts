/**
 * Triggers the browser/OS print dialog cleanly via a same-origin Blob iframe
 * (avoiding popup blockers after async API calls), falling back to a new tab if needed.
 */
export async function triggerDirectPrint(pdfUrl: string): Promise<void> {
  if (!pdfUrl) return;
  try {
    const res = await fetch(pdfUrl);
    if (!res.ok) throw new Error('Failed to fetch printable PDF');
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '1px';
    iframe.style.height = '1px';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    iframe.src = blobUrl;

    await new Promise<void>((resolve) => {
      const cleanup = () => {
        setTimeout(() => {
          try {
            iframe.remove();
          } catch {}
          URL.revokeObjectURL(blobUrl);
        }, 60_000);
      };

      const timer = setTimeout(() => {
        resolve();
        cleanup();
      }, 4000);

      iframe.onload = () => {
        clearTimeout(timer);
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
          resolve();
          cleanup();
        } catch {
          window.open(pdfUrl, '_blank', 'noopener');
          resolve();
          cleanup();
        }
      };

      document.body.appendChild(iframe);
    });
  } catch {
    window.open(pdfUrl, '_blank', 'noopener');
  }
}
