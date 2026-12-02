'use strict';

const {
  loadUsers,
  saveUsers,
  findUser,
  createUser,
  updatePassword,
  removeUser,
} = require('./lib/store');

function usage() {
  console.log(`
LSPD 内部系统 - 账号管理工具

用法：
  node manage.js list                         查看所有账号
  node manage.js add <警号> <密码> [姓名] [角色]   新增账号
  node manage.js passwd <警号> <新密码>       修改密码
  node manage.js remove <警号>              删除账号

示例：
  node manage.js add 21001 114514 张警官 officer
  node manage.js passwd admin MyNewPass123
`);
}

function main() {
  const [command, ...args] = process.argv.slice(2);

  if (!command || command === 'help' || command === '-h' || command === '--help') {
    usage();
    return;
  }

  const data = loadUsers();

  if (command === 'list') {
    if (data.users.length === 0) {
      console.log('当前没有任何账号。');
      return;
    }
    console.log(`共 ${data.users.length} 个账号：\n`);
    console.log('警号'.padEnd(18) + '姓名'.padEnd(16) + '职级'.padEnd(20) + '创建时间');
    console.log('-'.repeat(72));
    for (const user of data.users) {
      console.log(
        String(user.username).padEnd(18) +
          String(user.displayName || '').padEnd(16) +
          String(user.rank || '').padEnd(20) +
          (user.createdAt || '')
      );
    }
    return;
  }

  if (command === 'add') {
    const [username, password, displayName, role] = args;
    if (!username || !password) {
      console.error('用法：node manage.js add <警号> <密码> [姓名] [角色]');
      process.exitCode = 1;
      return;
    }
    const user = createUser(data, { username, password, displayName, role });
    saveUsers(data);
    console.log(`已新增账号：${user.username}（${user.displayName}，角色：${user.role}）`);
    return;
  }

  if (command === 'passwd' || command === 'password') {
    const [username, password] = args;
    if (!username || !password) {
      console.error('用法：node manage.js passwd <警号> <新密码>');
      process.exitCode = 1;
      return;
    }
    const user = updatePassword(data, username, password);
    saveUsers(data);
    console.log(`已更新账号 ${user.username} 的密码。`);
    return;
  }

  if (command === 'remove' || command === 'delete') {
    const [username] = args;
    if (!username) {
      console.error('用法：node manage.js remove <警号>');
      process.exitCode = 1;
      return;
    }
    if (findUser(data, username) === null) {
      console.error(`用户 ${username} 不存在。`);
      process.exitCode = 1;
      return;
    }
    removeUser(data, username);
    saveUsers(data);
    console.log(`已删除账号：${username}`);
    return;
  }

  console.error(`未知命令：${command}`);
  usage();
  process.exitCode = 1;
}

try {
  main();
} catch (err) {
  console.error(`操作失败：${err.message}`);
  process.exitCode = 1;
}
