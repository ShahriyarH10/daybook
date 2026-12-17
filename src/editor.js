// Bundled into public/vendor/editor.js with `npm run build:editor`.
import { Editor, Extension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Link from '@tiptap/extension-link';
import Image from '@tiptap/extension-image';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import TextAlign from '@tiptap/extension-text-align';
import Highlight from '@tiptap/extension-highlight';
import Color from '@tiptap/extension-color';
import TextStyle from '@tiptap/extension-text-style';
import FontFamily from '@tiptap/extension-font-family';
import Placeholder from '@tiptap/extension-placeholder';
import CharacterCount from '@tiptap/extension-character-count';
import Typography from '@tiptap/extension-typography';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import { marked } from 'marked';

// A note may come from anyone, so it must not be able to style itself over the page.
// The stock extensions copy these two attributes through unchecked.
const COLOR = /^(#[0-9a-f]{3,8}|[a-z]{3,20}|rgba?\([\d\s.,%/]+\))$/i;
const SafeHighlight = Highlight.extend({
  addAttributes() {
    const { color } = this.parent();
    return { color: { ...color, parseHTML: el => { const c = (color.parseHTML(el) || '').trim(); return COLOR.test(c) ? c : null; } } };
  }
});
// Colour, font and size are written back into a style attribute, so only plain values may pass.
// var() in particular can carry quoted text that turns into extra styles.
const FONT = /^[\w\s,'"-]{1,200}$/, SIZE = /^(\d{1,3}(\.\d+)?(px|pt|em|rem|%)|[a-z-]{3,10})$/i;
const only = (re, value) => { const v = (value || '').trim(); return re.test(v) ? v : null; };
const safeStyle = (Base, name, re) => Base.extend({
  addGlobalAttributes() {
    return this.parent().map(g => ({ ...g, attributes: { ...g.attributes, [name]: { ...g.attributes[name], parseHTML: el => only(re, el.style[name]) } } }));
  }
});
const SafeColor = safeStyle(Color, 'color', COLOR), SafeFontFamily = safeStyle(FontFamily, 'fontFamily', FONT);
const SafeLink = Link.extend({
  addAttributes() { const { class: _, ...rest } = this.parent(); return rest; }
});

// font-size as a textStyle attribute, e.g. setFontSize('18px')
const FontSize = Extension.create({
  name: 'fontSize',
  addGlobalAttributes() {
    return [{
      types: ['textStyle'],
      attributes: {
        fontSize: {
          default: null,
          parseHTML: el => only(SIZE, el.style.fontSize),
          renderHTML: a => (a.fontSize ? { style: `font-size:${a.fontSize}` } : {})
        }
      }
    }];
  },
  addCommands() {
    return {
      setFontSize: size => ({ chain }) => chain().setMark('textStyle', { fontSize: size }).run(),
      unsetFontSize: () => ({ chain }) => chain().setMark('textStyle', { fontSize: null }).removeEmptyTextStyle().run()
    };
  }
});

export function createEditor({ element, content, placeholder, editable = true, onUpdate, onSelectionUpdate, editorProps }) {
  return new Editor({
    element, content, editable, editorProps,
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3, 4] } }),
      Underline, Subscript, Superscript, TextStyle, SafeColor, SafeFontFamily, FontSize,
      SafeHighlight.configure({ multicolor: true }),
      SafeLink.configure({ openOnClick: !editable, autolink: true, HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' } }),
      Image.configure({ allowBase64: true }),
      Table.configure({ resizable: true }), TableRow, TableHeader, TableCell,
      TaskList, TaskItem.configure({ nested: true }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Placeholder.configure({ placeholder }),
      CharacterCount, Typography
    ],
    onUpdate, onSelectionUpdate, onTransaction: onSelectionUpdate
  });
}

// Older notes were plain text or Markdown. The result still goes through the editor, which drops anything unsafe.
export function markdownToHtml(text) {
  return marked.parse(text, { gfm: true, breaks: true })
    .replace(/<li><input (checked="" )?disabled="" type="checkbox">\s*/g, (m, c) => `<li data-type="taskItem" data-checked="${!!c}">`)
    .replace(/<ul>(\s*<li data-type="taskItem")/g, '<ul data-type="taskList">$1');
}
