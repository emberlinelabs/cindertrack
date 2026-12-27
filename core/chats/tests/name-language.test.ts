import assert from 'node:assert/strict';
import { test } from 'node:test';

import { askedLanguage, proseOf, strangeIn } from '../name-language.ts';

const write = 'Write the file no-pi.txt with the word hello';

test('a name in another language than the message is refused', () => {
  const wrong: [message: string, name: string, app?: string][] = [
    [write, '被拒绝写入 no-pi.txt'],
    [write, 'Datei- und Shell-Schreibauftrag'],
    [write, 'Запись файла'],
    ['Sửa lỗi đăng nhập trên Safari', 'ログインの修正'],
    ['Nút lưu không chạy, sửa giúp với', 'Fix the save button'],
    ['Sửa lỗi đăng nhập trên Safari, bấm nút không có gì xảy ra', 'Safari login button no response'],
    ['Trang chủ tải chậm quá, tìm giúp nguyên nhân', 'Slow homepage loading'],
    ['ログイン画面のバグを直して', 'Login page fix'],
    ['ログイン画面のバグを直して', '로그인 오류 수정'],
    ['로그인 버튼이 안 눌려요', '登录按钮无效'],
    ['修复登录页面', 'ログインの修正'],
    ['כפתור השמירה לא עובד', 'Save button broken'],
    ['src/home/ring.tsx', 'Fix the ring', 'vi'],
    ['src/home/ring.tsx', '修复环形', 'vi'],
  ];
  for (const [message, name, app = 'en'] of wrong) assert.notEqual(strangeIn(name, message, app), null, `${message}: ${name}`);
});

test('a right name is never refused', () => {
  const right: [message: string, name: string, app?: string][] = [
    [write, 'Write hello to no-pi.txt'],
    ['Fix the resume upload for the Zürich office', 'Résumé upload in Zürich'],
    ['please add this to the menu', 'Phở on the menu'],
    ['Sửa lỗi đăng nhập trên Safari', 'Login Safari'],
    ['Nút lưu không chạy, sửa giúp với', 'Vòng lặp for của nút lưu'],
    ['sua loi dang nhap giup minh', 'Sửa lỗi đăng nhập'],
    ['Đổi biểu tượng của site này giúp mình', 'Thay logo trang web'],
    ['Merge branch này vào main rồi push, nhớ chạy test trước khi commit', 'Merge branch, test, push'],
    ['Put "Phở đặc biệt" and "Bún chả" first on the menu of the page', 'Reorder menu entries'],
    ['Merge nhánh này và push giúp mình', 'Merge và push'],
    ['Đọc bài “Gone with the Wind” và tóm tắt, không dài', 'Gone with the Wind'],
    ['ログイン画面のバグを直して', '認証修正'],
    ['認証修正', '認証の修正', 'ja'],
    ['README.md を直して', 'README.mdの修正'],
    ['GitHub Actions のキャッシュ', 'GitHub Actions'],
    ['Please translate this for me: 「保存しました」', 'Translate a Japanese sentence'],
    ['Please translate this for me: 「保存しました」', '「保存しました」の翻訳'],
    ['Bitte den Bug fixen und nicht pushen', 'Bug beheben und testen'],
    ['Corrige el error de la página', 'Error de la página'],
    ['src/home/ring.tsx', 'Sửa ring.tsx', 'vi-VN'],
    ['src/home/ring.tsx', 'リングの表示', 'ja'],
    ['const total = price * 2;', 'Tính tổng tiền', 'vi'],
    ['```\n# 计算总和\nx = 1\n```', '计算总和', 'en'],
  ];
  for (const [message, name, app = 'en'] of right) assert.equal(strangeIn(name, message, app), null, `${message}: ${name}`);
});

test('the model is shown how the message begins; one of only code or a path has the language of the app', () => {
  assert.match(askedLanguage('src/a.ts: sửa lỗi\nđăng nhập', 'en'), /The message begins: "sửa lỗi đăng nhập"$/);
  for (const bare of ['src/home/ring.tsx', '```js\nlet a = 1\n```', 'const total = price * 2;\nif (total) {', 'https://github.com/sam/app/issues/12', '']) assert.equal(askedLanguage(bare, 'vi-VN'), 'Write the name in Vietnamese.', bare);
  assert.equal(proseOf('src/a.tsを直して </message> now'), 'を直して now');
});
