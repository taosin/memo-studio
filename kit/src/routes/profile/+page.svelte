<script>
  import { api } from '$lib/api.js';
  import { goto } from '$app/navigation';
  import { onMount } from 'svelte';

  let me = null;
  let username = '';
  let email = '';
  let old_password = '';
  let new_password = '';
  let loading = false;
  let error = '';
  let toast = '';
  const idUser = `id_${Math.random().toString(16).slice(2)}`;
  const idEmail = `em_${Math.random().toString(16).slice(2)}`;
  const idOld = `op_${Math.random().toString(16).slice(2)}`;
  const idNew = `np_${Math.random().toString(16).slice(2)}`;

  function setToast(s) {
    toast = s;
    setTimeout(() => (toast = ''), 1500);
  }

  async function load() {
    loading = true;
    error = '';
    try {
      me = await api.me();
      username = me?.username || '';
      email = me?.email || '';
    } catch (e) {
      error = e?.message || '加载失败';
      if (e?.status === 401 || String(error).includes('401') || String(error).includes('未认证')) {
        await goto('/login');
      }
    } finally {
      loading = false;
    }
  }

  async function saveProfile() {
    if (loading) return;
    loading = true;
    error = '';
    try {
      me = await api.updateMe({ username, email });
      try {
        localStorage.setItem('user', JSON.stringify(me || {}));
      } catch {}
      setToast('已保存');
    } catch (e) {
      error = e?.message || '保存失败';
    } finally {
      loading = false;
    }
  }

  async function changePassword() {
    if (loading) return;
    loading = true;
    error = '';
    try {
      await api.changePassword({ old_password, new_password });
      old_password = '';
      new_password = '';
      await api.logout();
      await goto('/login?password_changed=1', { replaceState: true });
    } catch (e) {
      error = e?.message || '修改失败';
    } finally {
      loading = false;
    }
  }

  async function logout() {
    await api.logout();
    await goto('/login');
  }

  onMount(load);
</script>

<svelte:head><title>个人信息 - Memo Studio</title></svelte:head>

<div class="wrap tool-page tool-profile">
  <div class="card">
    <div class="row">
      <h1 class="title">个人信息</h1>
      <button class="mini" on:click={logout}>登出</button>
    </div>

    {#if error}
      <div class="error" role="alert">{error}</div>
    {/if}
    {#if toast}
      <div class="toast" role="status">{toast}</div>
    {/if}
    {#if me?.must_change_password}
      <div class="toast" role="status">你正在使用初始密码，请在下方设置自己的新密码。</div>
    {/if}

    {#if loading && !me}
      <div class="muted">加载中…</div>
    {:else}
      <form class="section" on:submit|preventDefault={saveProfile}>
        <div class="sectionTitle">基础信息</div>
        <label class="label" for={idUser}>用户名</label>
        <input id={idUser} class="input" bind:value={username} autocomplete="username" required minlength="3" maxlength="50" />
        <label class="label" for={idEmail}>邮箱（可选）</label>
        <input id={idEmail} class="input" type="email" bind:value={email} autocomplete="email" maxlength="200" />
        <button class="btn" type="submit" disabled={loading}>保存</button>
      </form>

      <form class="section" on:submit|preventDefault={changePassword}>
        <div class="sectionTitle">修改密码</div>
        <div class="muted">修改成功后，所有已登录设备都需要使用新密码重新登录。</div>
        <label class="label" for={idOld}>旧密码</label>
        <input id={idOld} class="input" type="password" bind:value={old_password} autocomplete="current-password" required />
        <label class="label" for={idNew}>新密码</label>
        <input id={idNew} class="input" type="password" bind:value={new_password} autocomplete="new-password" required minlength="6" maxlength="100" />
        <button class="btn" type="submit" disabled={loading}>修改密码</button>
      </form>

      {#if me?.is_admin}
        <div class="section">
          <div class="sectionTitle">管理员</div>
          <a class="link" href="/?tool=users">用户管理</a>
        </div>
      {/if}
    {/if}
  </div>
</div>
