<script>
  import { api } from '$lib/api.js';
  import { workspaceAfterLogin } from '$lib/workspace.js';
  import { goto } from '$app/navigation';
  import { onMount } from 'svelte';

  import Eye from '@lucide/svelte/icons/eye';
  import EyeOff from '@lucide/svelte/icons/eye-off';
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import Info from '@lucide/svelte/icons/info';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';

  let showPassword = false;
  let username = 'admin';
  let password = '';
  let loading = false;
  let error = '';
  let notice = '';
  const uid = `u_${Math.random().toString(16).slice(2)}`;
  const pid = `p_${Math.random().toString(16).slice(2)}`;

  onMount(() => {
    if (new URLSearchParams(window.location.search).has('expired')) notice = '登录已过期，请重新登录。';
    if (new URLSearchParams(window.location.search).get('password_changed') === '1') {
      notice = '密码已修改，请使用新密码重新登录。';
    }
    try {
      const t = localStorage.getItem('token');
      const user = JSON.parse(localStorage.getItem('user') || '{}');
      if (t) goto(workspaceAfterLogin(user, window.location.search));
    } catch {}
  });

  async function submit() {
    if (loading) return;
    loading = true;
    notice = '';
    error = '';
    try {
      const res = await api.login(username.trim(), password);
      try {
        localStorage.setItem('token', res.token);
        localStorage.setItem('user', JSON.stringify(res.user || {}));
      } catch {}
      await goto(workspaceAfterLogin(res.user, window.location.search));
    } catch (e) {
      error = e?.message || '登录失败';
    } finally {
      loading = false;
    }
  }
</script>

<svelte:head><title>登录 - Memo Studio</title></svelte:head>

<div class="login-page">
  <div class="login-spread">
    <div class="cover"><img src="/studio-cover.webp" alt="" width="1000" height="1250" fetchpriority="high" /></div>
    <section class="login-sheet" aria-labelledby="login-title">
      <form on:submit|preventDefault={submit}>
        <h1 id="login-title">登录工作台</h1>
        {#if notice}
          <p class="notice" role="status"><Info size={16} />{notice}</p>
        {/if}
        <label for={uid}>用户名</label>
        <input id={uid} class="field" bind:value={username} autocomplete="username" autocapitalize="none" spellcheck="false" required />
        <label for={pid}>密码</label>
        <div class="password-field">
          <input id={pid} class="field" type={showPassword ? 'text' : 'password'} bind:value={password} autocomplete="current-password" required />
          <button class="reveal" type="button" aria-label={showPassword ? '隐藏密码' : '显示密码'} aria-pressed={showPassword} on:click={() => showPassword = !showPassword}>
            {#if showPassword}<EyeOff size={18} />{:else}<Eye size={18} />{/if}
          </button>
        </div>
        {#if error}<p class="error" role="alert">{error}</p>{/if}
        <button class="submit" type="submit" disabled={loading}>
          {loading ? '登录中…' : '登录'}{#if loading}<LoaderCircle size={18} class="spinning" />{:else}<ArrowRight size={18} />{/if}
        </button>
        <details class="first-login">
          <summary>首次登录说明<ChevronDown size={15} /></summary>
          <p>管理员用户名为 <strong>admin</strong>。初始密码由部署时的 <code>MEMO_ADMIN_PASSWORD</code> 设置，或在首次启动时输出到后端日志。</p>
        </details>
      </form>
    </section>
  </div>
</div>

<style>
  .login-page { min-height: calc(100dvh - var(--header-height)); display: grid; place-items: center; padding: clamp(14px, 2.5vw, 32px); }
  .login-spread { display: grid; grid-template-columns: 1fr 1fr; width: min(920px, 100%); overflow: hidden; border-radius: 12px; border: 1px solid var(--border); background: var(--panel); box-shadow: var(--shadow); }
  .cover { position: relative; min-height: clamp(350px, 53dvh, 490px); background: #242832; }
  .cover img { position: absolute; inset: 0; width: 100%; height: 100%; display: block; object-fit: cover; object-position: 50% 46%; }
  .login-sheet { display: grid; align-content: center; padding: clamp(20px, 3vw, 44px); min-width: 0; }
  form { width: 100%; max-width: 370px; margin-inline: auto; }
  h1 { margin: 0 0 16px; font: 600 clamp(24px, 2.2vw, 30px)/1.2 var(--font-display); letter-spacing: -.04em; }
  label { display: block; font-size: 14px; font-weight: 650; margin: 12px 0 4px; }
  .field { width: 100%; min-height: 40px; border-radius: 7px; border: 1px solid var(--border-2); background: var(--bg); color: var(--text); padding: 7px 11px; }
  .field:hover { border-color: var(--muted); }
  .password-field { position: relative; }
  .password-field input { padding-right: 48px; }
  .reveal { position: absolute; right: 3px; top: 50%; transform: translateY(-50%); background: transparent; border: 0; border-radius: 6px; color: var(--muted); width: 41px; height: 39px; display: grid; place-items: center; cursor: pointer; }
  .reveal:hover { color: var(--accent); }
  .submit { display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%; min-height: 40px; margin-top: 16px; padding: 7px 12px; cursor: pointer; border: 1px solid transparent; border-radius: 7px; background: var(--accent); color: var(--on-accent); font-weight: 650; }
  .submit:hover:enabled { filter: brightness(.93); }
  .submit:disabled { opacity: .75; }
  .notice, .error { display: flex; align-items: center; gap: 9px; padding: 10px 12px; margin: 10px 0; border-radius: 7px; font-size: 13px; }
  .notice { background: var(--accent-soft); color: var(--accent); }
  .error { color: var(--danger); background: color-mix(in srgb, var(--danger) 9%, transparent); }
  .first-login { margin-top: 16px; padding-top: 10px; border-top: 1px solid var(--border); color: var(--muted); font-size: 13px; }
  summary { display: flex; align-items: center; justify-content: space-between; gap: 8px; list-style: none; cursor: pointer; }
  summary::-webkit-details-marker { display: none; }
  details[open] summary :global(svg) { transform: rotate(180deg); }
  .first-login p { margin: 12px 0 0; overflow-wrap: anywhere; }
  @media (prefers-reduced-motion: no-preference) {
    :global(.spinning) { animation: login-spin 1s linear infinite; }
    @keyframes login-spin { to { transform: rotate(360deg); } }
  }
  @media (max-width: 700px) {
    .login-page { padding: 12px 10px; align-content: start; }
    .login-spread { max-width: 460px; grid-template-columns: minmax(0, 1fr); }
    .cover { min-height: 0; height: clamp(96px, 27vw, 124px); }
    .cover img { object-position: 50% 27%; }
    .login-sheet { padding: 16px clamp(14px, 4vw, 20px); }
    .field, .submit { min-height: 44px; }
  }
</style>
