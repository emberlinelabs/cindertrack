import { expect, test } from 'vitest';
import { asWritten, drawn, formulaIn, learnToDraw, withFormulas } from '../maths.ts';

const found = (text: string, grows = false) => [...withFormulas(text, grows).matchAll(/`(\uE000[^\uE001]*\uE001)`/g)].map(([, code]) => formulaIn(code!)!.written);

test('a formula is taken for one, in all the ways agents write it', () => {
  const all = ['$x^2$', '$O(n \\log n)$', '$n$', '$a = b$', '$\\frac{a}{b}$', '$x \\text{ if } y > 0$', '$v_{max}$', '$$\\int_0^1 x\\,dx$$', '\\(e^{i\\pi}\\)', '\\[\nx = 1\n\\]', '$$\nspeed = \\frac{way}{time}\n$$'];
  for (const one of all) expect(found(one), one).toEqual([one]);
  expect(found('With $x_1$, $x_2$ and ($y$).')).toEqual(['$x_1$', '$x_2$', '$y$']);
  expect(found('$5 is not $x^2$')).toEqual(['$x^2$']);
});

test('money, names of a shell and code are left alone', () => {
  const none = [
    'It costs $5 and $10.', 'from $5M to $10M', 'between $5 and 10$', '$5$', '$1,000$', 'US$5 or US$6', 'cost 5$, x_1 was 3$', '$20k$',
    '$HOME/$USER', 'echo $HOME and $PATH_A:$PATH_B', '$HOME$', '$FOO_BAR$', '$MY_X$', '$a$b', 'kill $$; wait $$', '${a}_b$', '$i=$j',
    '`$x^2$`', '``a $x$ ` b``', '```sh\necho $x^2$\n```', '- ~~~\n  $x^2$\n  ~~~', 'https://a.b/$x^2$', '[a]($x$)', '\\$x^2$', '\\[x\\]', '\\[a_b\\](c)', '$à x^2$',
  ];
  for (const one of none) expect(withFormulas(one), one).toBe(one);
});

test('between other lines, in a quote and in a table it is whole; code set in by blanks gets it back as it was', () => {
  const quoted = withFormulas('> so\n> $$\n> x\n> = 1\n> $$').match(/`([^`]*)`/)![1]!;
  expect(formulaIn(quoted)).toMatchObject({ tex: '\nx\n= 1\n', isDisplay: true });
  expect(withFormulas('| $|x|^2$ |')).toContain('\\|x\\|^2');
  expect(asWritten(withFormulas('    a $x^2$ b'))).toBe('    a $x^2$ b');
  expect(found('And\n\n$$\nx = 1\n', true)).toEqual(['$$\nx = 1']);
  expect(found('And\n\n$$\nx = 1\n')).toEqual([]);
});

test('it is drawn as MathML, a broken one is not, and none leads or loads anywhere', async () => {
  await learnToDraw();
  const draw = (tex: string) => drawn({ tex, written: tex, isDisplay: false });
  expect(draw('x^2')).toContain('<msup>');
  expect(draw('\\frac{a')).toBeNull();
  expect(draw('\\href{https://a.b}{x}')).toBeNull();
  expect(draw('\\includegraphics{a.png}')).toBeNull();
  expect(draw('<img src=x>')).not.toContain('<img');
});
