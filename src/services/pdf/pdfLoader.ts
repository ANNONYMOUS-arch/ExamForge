import type { PdfTextItemLike } from './pdfNormalizer';

export interface PdfPageHandle {
  getTextContent: () => Promise<{ items: ReadonlyArray<PdfTextItemLike> }>;
  cleanup?: () => void | boolean;
}

export interface PdfDocumentHandle {
  numPages: number;
  getPage: (pageNumber: number) => Promise<PdfPageHandle>;
  destroy: () => Promise<void> | void;
}

export type PdfDocumentLoader = (bytes: Uint8Array) => Promise<PdfDocumentHandle>;

let workerConfigured = false;

export const loadBrowserPdfDocument: PdfDocumentLoader = async (bytes: Uint8Array) => {
  const pdfjs = await import('pdfjs-dist');
  if (!workerConfigured) {
    const workerModule = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
    pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;
    workerConfigured = true;
  }

  const loadingTask = pdfjs.getDocument({
    data: bytes,
    useWorkerFetch: false,
  });

  const pdfDoc = await loadingTask.promise;

  return {
    numPages: pdfDoc.numPages,
    getPage: async (pageNumber: number) => {
      const page = await pdfDoc.getPage(pageNumber);
      return {
        getTextContent: async () => {
          const content = await page.getTextContent();
          return {
            items: content.items as ReadonlyArray<PdfTextItemLike>,
          };
        },
        cleanup: () => {
          page.cleanup();
        },
      };
    },
    destroy: async () => {
      await loadingTask.destroy();
    },
  };
};
