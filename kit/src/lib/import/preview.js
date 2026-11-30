export function previewImportFiles(files, options) {
  const worker = new Worker(new URL('./prepare.worker.js', import.meta.url), { type: 'module' });
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => {
      worker.terminate();
      if (data.error) reject(new Error(data.error));
      else resolve(data.preview);
    };
    worker.onerror = () => {
      worker.terminate();
      reject(new Error('无法加载文件解析器，请刷新页面后重试'));
    };
    try { worker.postMessage({ files, paths: files.map((file) => file.webkitRelativePath), options }); }
    catch (error) { worker.terminate(); reject(error); }
  });
}
