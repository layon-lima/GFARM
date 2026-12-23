import { parseNfeXml } from './nfeParser.js';

// O arquivo inteiro permanece no navegador. Só os dados conferidos seguem para o motor.
export async function lerArquivoNfe(file) {
  if (!file.size || file.size > 12 * 1024 * 1024) throw new Error('Escolha um PDF ou XML de até 12 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const inicio = new TextDecoder().decode(bytes.subarray(0, 1024));
  if (inicio.trimStart().startsWith('<')) {
    return { ...parseNfeXml(new TextDecoder().decode(bytes)), formato: 'XML' };
  }
  if (!inicio.includes('%PDF-')) throw new Error('Escolha o XML da NF-e ou o PDF do DANFE.');

  // O leitor e o worker são arquivos do próprio GFARM e só carregam ao abrir um PDF.
  const [pdf, worker, { parseDanfePages }] = await Promise.all([
    import('pdfjs-dist/build/pdf.mjs'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    import('./danfePdf.js'),
  ]);
  pdf.GlobalWorkerOptions.workerSrc = worker.default;
  const leitura = pdf.getDocument({ data: bytes, isEvalSupported: false, useWorkerFetch: false,
    disableFontFace: true, isOffscreenCanvasSupported: false, useWasm: false, verbosity: 0 });
  const pages = [];
  try {
    const doc = await leitura.promise;
    if (doc.numPages > 50) throw new Error();
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const { items } = await page.getTextContent();
      pages.push(items);
      page.cleanup();
    }
  } catch {
    throw new Error('Não consegui ler o DANFE. Use um PDF com texto, sem senha e com até 50 páginas, ou o XML da NF-e.');
  } finally {
    await leitura.destroy();
  }
  return { ...parseDanfePages(pages), formato: 'PDF' };
}
