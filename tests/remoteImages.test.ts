import { expect, it } from 'vitest';
import { secureImages } from '../src/remoteImages';

function secured(html: string) {
  const box = document.createElement('div');
  box.innerHTML = html;
  box.querySelectorAll('*').forEach(secureImages);
  return box;
}

it('asks for http and scheme-less images over https', () => {
  const src = (html: string) => secured(html).querySelector('img')!.getAttribute('src');
  expect(src('<img src="http://shop.example.com/barcode.jsp?type=code39&amp;msg=1">')).toBe('https://shop.example.com/barcode.jsp?type=code39&msg=1');
  expect(src('<img src="//cdn.example.com/a.png">')).toBe('https://cdn.example.com/a.png');
  expect(src('<img src="https://cdn.example.com/a.png?u=http://b.example.com">')).toBe('https://cdn.example.com/a.png?u=http://b.example.com');
  expect(src('<img src="data:image/png;base64,//8A">')).toBe('data:image/png;base64,//8A');
});

it('covers backgrounds, srcset and style sheets', () => {
  const box = secured(`<table background="http://a.example.com/bg.png"></table>
    <img srcset="http://a.example.com/1.png 1x, //a.example.com/2.png 2x">
    <p style="background:url('http://a.example.com/p.png')"></p>
    <style>.x{background:url(//a.example.com/x.png)}</style>`);
  expect(box.querySelector('table')!.getAttribute('background')).toBe('https://a.example.com/bg.png');
  expect(box.querySelector('img')!.getAttribute('srcset')).toBe('https://a.example.com/1.png 1x, https://a.example.com/2.png 2x');
  expect(box.querySelector('p')!.getAttribute('style')).toContain('https://a.example.com/p.png');
  expect(box.querySelector('style')!.textContent).toContain('url(https://a.example.com/x.png)');
});

it('leaves links alone', () => {
  expect(secured('<a href="http://example.com/">x</a>').querySelector('a')!.getAttribute('href')).toBe('http://example.com/');
});
