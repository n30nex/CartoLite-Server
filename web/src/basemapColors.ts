import type { BasemapStyle } from './preferences';

// The same vector source and layer IDs stay alive through a style change.
// Colours are local; changing appearance never reloads the live map or feed.
export const BASEMAP_COLORS: Record<BasemapStyle, Record<string, string>> = {
  dark: {
    '#0b151b': '#1c1d30', '#142720': '#262c3c', '#16271f': '#272d3f', '#111d20': '#222436',
    '#18242a': '#252738', '#172820': '#252b39', '#1b2a22': '#2d3043', '#142126': '#292a3c',
    '#071f2b': '#0d1323', '#245061': '#354968', '#708792': '#8b93b4', '#4b626c': '#636e95',
    '#34444b': '#4a526d', '#2a383e': '#393f57', '#628b9b': '#8daace', '#08161d': '#101323',
    '#93a5ad': '#b6bcd0', '#899ca5': '#a1abc6', '#c1d0d6': '#ebeafa', '#a9bbc3': '#c6cce3',
  },
  light: {
    '#0b151b': '#eef1ee', '#142720': '#d7e2d5', '#16271f': '#e0e8db', '#111d20': '#e6eae1',
    '#18242a': '#e0e2de', '#172820': '#d2dfd0', '#1b2a22': '#dae2d4', '#142126': '#e7e9e3',
    '#071f2b': '#b9d6df', '#245061': '#8cb8c6', '#708792': '#7a8e91', '#4b626c': '#97aaa9',
    '#34444b': '#a3b0ae', '#2a383e': '#bfc9c4', '#628b9b': '#477283', '#08161d': '#dbe9eb',
    '#93a5ad': '#405e66', '#899ca5': '#536a70', '#c1d0d6': '#263e48', '#a9bbc3': '#45606a',
  },
  streets: {
    '#0b151b': '#f0eadb', '#142720': '#c0d6aa', '#16271f': '#d3dfb7', '#111d20': '#e2e5c7',
    '#18242a': '#e6ddcc', '#172820': '#becfae', '#1b2a22': '#c7d2b1', '#142126': '#e7e0ce',
    '#071f2b': '#a4cddd', '#245061': '#7cb5cc', '#708792': '#9a8d76', '#4b626c': '#ad9c82',
    '#34444b': '#bf9d6a', '#2a383e': '#c9bca4', '#628b9b': '#3e7287', '#08161d': '#e8efe8',
    '#93a5ad': '#5b574c', '#899ca5': '#746853', '#c1d0d6': '#3d443c', '#a9bbc3': '#62644f',
  },
};
