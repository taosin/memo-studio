<script>
  import { api } from "$lib/api.js";
  import { onMount } from "svelte";
  import { goto } from "$app/navigation";

  let users = [];
  let loading = false;
  let error = "";
  let toast = "";

  let newUsername = "";
  let newPassword = "";
  let newEmail = "";
  let newIsAdmin = false;

  // 生成随机 ID 和 name 来防止浏览器自动填充
  const randomId1 = `field_${Math.random().toString(36).substring(2, 9)}`;
  const randomId2 = `field_${Math.random().toString(36).substring(2, 9)}`;
  const randomId3 = `field_${Math.random().toString(36).substring(2, 9)}`;

  function removeReadonly(event) {
    event.target.removeAttribute("readonly");
  }

  function setToast(s) {
    toast = s;
    setTimeout(() => (toast = ""), 1500);
  }

  async function load() {
    loading = true;
    error = "";
    try {
      users = await api.adminListUsers();
    } catch (e) {
      error = e?.message || "加载失败";
      if (String(error).includes("未认证")) {
        await goto("/login");
      }
    } finally {
      loading = false;
    }
  }

  async function createUser() {
    loading = true;
    error = "";
    try {
      await api.adminCreateUser({
        username: newUsername,
        password: newPassword,
        email: newEmail,
        is_admin: newIsAdmin,
      });
      newUsername = "";
      newPassword = "";
      newEmail = "";
      newIsAdmin = false;
      setToast("已创建");
      await load();
    } catch (e) {
      error = e?.message || "创建失败";
    } finally {
      loading = false;
    }
  }

  async function saveUser(u) {
    loading = true;
    error = "";
    try {
      await api.adminUpdateUser(u.id, {
        username: u.username,
        email: u.email || "",
        is_admin: !!u.is_admin,
      });
      setToast("已保存");
      await load();
    } catch (e) {
      error = e?.message || "保存失败";
    } finally {
      loading = false;
    }
  }

  async function delUser(id) {
    if (!confirm("确定删除该用户吗？")) return;
    loading = true;
    error = "";
    try {
      await api.adminDeleteUser(id);
      setToast("已删除");
      await load();
    } catch (e) {
      error = e?.message || "删除失败";
    } finally {
      loading = false;
    }
  }

  onMount(load);
</script>

<svelte:head><title>用户管理 - Memo Studio</title></svelte:head>

<div class="wrap tool-page tool-users">
  <div class="card">
    <div class="row">
      <h1 class="title">用户管理</h1>
      <a class="link" href="/?tool=profile">返回个人信息</a>
    </div>

    {#if error}
      <div class="error" role="alert">{error}</div>
    {/if}
    {#if toast}
      <div class="toast" role="status">{toast}</div>
    {/if}

    <div class="section">
      <div class="sectionTitle">新增用户</div>
      <div class="grid">
        <input
          class="input"
          id={randomId1}
          name={randomId1}
          placeholder="用户名"
          aria-label="新用户的用户名"
          bind:value={newUsername}
          autocomplete="nope"
          readonly
          on:focus={removeReadonly}
        />
        <input
          class="input"
          type="password"
          id={randomId2}
          name={randomId2}
          placeholder="密码"
          aria-label="新用户的密码"
          bind:value={newPassword}
          autocomplete="new-password"
          readonly
          on:focus={removeReadonly}
        />
        <input
          class="input"
          id={randomId3}
          name={randomId3}
          placeholder="邮箱(可选)"
          aria-label="新用户的邮箱（可选）"
          bind:value={newEmail}
          autocomplete="nope"
          readonly
          on:focus={removeReadonly}
        />
        <label class="chk">
          <input type="checkbox" bind:checked={newIsAdmin} />
          管理员
        </label>
        <button class="btn" on:click={createUser} disabled={loading}
          >创建</button
        >
      </div>
    </div>

    <div class="section">
      <div class="sectionTitle">用户列表</div>
      {#if loading && users.length === 0}
        <div class="muted">加载中…</div>
      {:else}
        <div class="table">
          <div class="tr head">
            <div>ID</div>
            <div>用户名</div>
            <div>邮箱</div>
            <div>管理员</div>
            <div>操作</div>
          </div>
          {#each users as u (u.id)}
            {@const randomId4 = `user_${u.id}_${Math.random().toString(36).substring(2, 7)}`}
            {@const randomId5 = `email_${u.id}_${Math.random().toString(36).substring(2, 7)}`}
            <div class="tr">
              <div class="id">{u.id}</div>
              <div>
                <input
                  class="cell"
                  id={randomId4}
                  name={randomId4}
                  aria-label="用户名"
                  bind:value={u.username}
                  autocomplete="nope"
                  readonly
                  on:focus={removeReadonly}
                />
              </div>
              <div>
                <input
                  class="cell"
                  id={randomId5}
                  name={randomId5}
                  aria-label="邮箱"
                  bind:value={u.email}
                  autocomplete="nope"
                  readonly
                  on:focus={removeReadonly}
                />
              </div>
              <div>
                <label class="chk"><input type="checkbox" bind:checked={u.is_admin} /> 管理员</label>
              </div>
              <div class="ops">
                <button
                  class="mini"
                  on:click={() => saveUser(u)}
                  disabled={loading}>保存</button
                >
                <button
                  class="mini danger"
                  on:click={() => delUser(u.id)}
                  disabled={loading}>删除</button
                >
              </div>
            </div>
          {/each}
        </div>
      {/if}
    </div>
  </div>
</div>
