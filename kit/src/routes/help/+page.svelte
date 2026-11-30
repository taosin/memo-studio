<script>
  import { onMount } from "svelte";

  let isAdmin = false;

  onMount(() => {
    function syncRole() {
      try {
        isAdmin = !!localStorage.getItem("token") && JSON.parse(localStorage.getItem("user") || "{}")?.is_admin === true;
      } catch {
        isAdmin = false;
      }
    }
    syncRole();
    window.addEventListener("storage", syncRole);
    return () => window.removeEventListener("storage", syncRole);
  });
</script>

<svelte:head>
  <title>帮助 - Memo Studio</title>
</svelte:head>

<div class="wrap tool-page tool-help">
  <div class="card">
    <div class="row">
      <h1 class="title">帮助</h1>
      <a class="link" href="/">返回笔记</a>
    </div>
    <p class="hint">宽屏可以并排查看笔记和工具。手机上点击「收起工具」即可回到刚才的笔记和草稿。</p>

    <section class="section" aria-labelledby="notes-heading">
      <h2 class="sectionTitle" id="notes-heading"><a href="/">笔记</a></h2>
      <ul class="list">
        <li>在「写作」中输入内容，可切到「预览」查看 Markdown 效果，点击「保存笔记」或按 <kbd>Ctrl / Cmd + Enter</kbd> 保存。正文中的 <code>#标签名</code> 会自动关联标签。</li>
        <li>点击「编辑」或双击笔记，可修改标题、正文、笔记本和附件。勾选「置顶」可让笔记优先显示。</li>
        <li>搜索框接受普通关键词，多个词用空格分开并同时匹配。展开「标签与记录」后选择标签可缩小范围，「加载更多」可查看较早的记录。</li>
        <li>「随机回顾」从当前账号的笔记中抽取内容。选中标签后，只从对应的笔记中抽取。</li>
        <li>按 <kbd>Ctrl / Cmd + K</kbd> 打开「快捷跳转」，搜索并前往其他工具。</li>
      </ul>
    </section>

    <section class="section" aria-labelledby="library-heading">
      <h2 class="sectionTitle" id="library-heading">资料库</h2>
      <ul class="list">
        <li>用<a href="/?tool=notebooks">笔记本</a>按主题归类。编辑时可勾选多个笔记本。删除笔记本后，其中的笔记仍保留。</li>
        <li>在<a href="/?tool=tags">标签库</a>点击「查看笔记」可查看该标签下的内容，也可改名、换色或合并标签。合并后，原标签下的笔记会转到目标标签。</li>
        <li>在<a href="/?tool=resources">资源库</a>上传附件，然后回到笔记编辑器勾选引用。要删除已被引用的附件，先在对应笔记中取消勾选并保存。</li>
      </ul>
    </section>

    <section class="section" aria-labelledby="data-heading">
      <h2 class="sectionTitle" id="data-heading">数据</h2>
      <ul class="list">
        <li>打开<a href="/?tool=stats">统计</a>可查看笔记、标签、资源、笔记本和置顶数量，以及最近 7 天的新建和更新数量。</li>
        <li>打开<a href="/?tool=import">导入</a>，可多选苹果备忘录 Markdown、flomo HTML、熊掌记 TextBundle 或备份、普通 Markdown 及其 ZIP 压缩包。核对预览后确认导入。支持上传或粘贴 Memo Studio JSON，附件文件需另行上传。重复导入会新建笔记。</li>
        <li>用<a href="/?tool=export">导出</a>下载 JSON 或 Markdown，默认 500 条，单次最多 2000 条。附件文件需要单独备份。</li>
      </ul>
      <details class="example">
        <summary>查看可导入的 JSON 数组示例</summary>
        <pre><code>{JSON.stringify([{ title: "标题", content: "内容", tags: ["标签"] }], null, 2)}</code></pre>
      </details>
    </section>

    <section class="section" aria-labelledby="account-heading">
      <h2 class="sectionTitle" id="account-heading">账户</h2>
      <ul class="list">
        <li>在<a href="/?tool=profile">个人信息</a>中修改用户名、邮箱和密码。改密后，所有已登录设备都需要使用新密码重新登录。</li>
        <li>在<a href="/?tool=settings">设置</a>中选择主题和资源库每页条数。这些偏好保存在当前浏览器。</li>
        {#if isAdmin}
          <li>管理员可在<a href="/?tool=users">用户管理</a>中创建、编辑和删除账号，或调整管理员权限。系统会保留至少一位管理员。</li>
        {:else}
          <li><span class="restricted">用户管理仅对管理员开放。</span></li>
        {/if}
      </ul>
    </section>
  </div>
</div>
