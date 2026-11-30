import { prepareFileImport } from './prepare.js';

self.onmessage = async ({ data: { files, paths, options } }) => {
  // Some browsers drop webkitRelativePath when a File crosses the worker boundary.
  const inputs = files.map((file, index) => paths[index]
    ? { name: file.name, webkitRelativePath: paths[index], size: file.size, slice: (start, end) => file.slice(start, end) }
    : file);
  try { self.postMessage({ preview: await prepareFileImport(inputs, options) }); }
  catch (error) { self.postMessage({ error: error?.message || '无法读取笔记文件' }); }
};
