import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = pdfWorker;

function PdfPage({ pdf, number }: { pdf: PDFDocumentProxy; number: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let renderTask: ReturnType<PDFPageProxy['render']> | undefined;
    setError(null);

    pdf.getPage(number).then(page => {
      if (cancelled) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const viewport = page.getViewport({ scale: 1.5 });
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(viewport.width * pixelRatio);
      canvas.height = Math.floor(viewport.height * pixelRatio);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      renderTask = page.render({
        canvas,
        viewport,
        transform: pixelRatio === 1 ? undefined : [pixelRatio, 0, 0, pixelRatio, 0, 0],
      });
      return renderTask.promise;
    }).catch(err => {
      if (!cancelled && err?.name !== 'RenderingCancelledException') {
        setError("Couldn't render this page.");
      }
    });

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdf, number]);

  if (error) return <div role="alert" style={{ color: '#b91c1c', padding: 24 }}>{error}</div>;
  return <canvas ref={canvasRef} aria-label={`Page ${number}`} style={{ display: 'block', maxWidth: '100%', height: 'auto', margin: '0 auto', background: '#fff' }} />;
}

export default function DocumentPreview({ bytes, mime, onClose }: {
  bytes: Uint8Array;
  mime: string;
  onClose: () => void;
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  useEffect(() => {
    if (mime !== 'application/pdf') return;
    let cancelled = false;
    setPdf(null);
    setError(null);
    const task = getDocument({ data: new Uint8Array(bytes) });
    task.promise.then(loaded => {
      if (cancelled) return;
      setPdf(loaded);
      setPageNumber(1);
    }).catch(() => {
      if (!cancelled) setError("Couldn't read this PDF.");
    });
    return () => {
      cancelled = true;
      void task.destroy();
    };
  }, [bytes, mime]);

  const isText = mime !== 'application/pdf' && mime === 'application/octet-stream' &&
    bytes.length > 0 && !bytes.subarray(0, Math.min(bytes.length, 8000)).some(b => b === 0 || (b < 9 || (b > 13 && b < 32)));

  return createPortal(
    <div data-watch-block role="dialog" aria-modal="true" aria-label="Document preview"
      style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,0.92)', display: 'flex', flexDirection: 'column', alignItems: 'center', padding: 24 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: 'min(900px, 90vw)', color: '#fff', marginBottom: 12 }}>
        <span>Document</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          {pdf && pdf.numPages > 1 && <>
            <button onClick={() => setPageNumber(n => Math.max(1, n - 1))} disabled={pageNumber === 1}>Previous</button>
            <span>Page {pageNumber} of {pdf.numPages}</span>
            <button onClick={() => setPageNumber(n => Math.min(pdf.numPages, n + 1))} disabled={pageNumber === pdf.numPages}>Next</button>
          </>}
          <button onClick={onClose} aria-label="Close document">Close</button>
        </div>
      </div>
      <div style={{ width: 'min(900px, 90vw)', flex: 1, minHeight: 0, overflow: 'auto', background: '#fff', borderRadius: 8 }}>
        {error ? <div role="alert" style={{ padding: 24, color: '#b91c1c' }}>{error}</div>
          : mime === 'application/pdf' ? (pdf ? <PdfPage key={pageNumber} pdf={pdf} number={pageNumber} /> : <div style={{ padding: 24 }}>Loading document…</div>)
          : isText ? <pre style={{ padding: 24, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', color: '#111' }}>{new TextDecoder().decode(bytes)}</pre>
          : <div role="alert" style={{ padding: 24, color: '#111' }}>
            {bytes[0] === 0x50 && bytes[1] === 0x4b || bytes[0] === 0xd0 && bytes[1] === 0xcf
              ? "This Word, Excel or PowerPoint file couldn't be converted for viewing right now. Please try again in a moment."
              : 'Preview is unavailable for this file type.'}
          </div>}
      </div>
      <span style={{ marginTop: 12, fontSize: 12, color: 'rgba(255,255,255,0.6)' }}>Secure media — close to return to chat</span>
    </div>,
    document.body,
  );
}
