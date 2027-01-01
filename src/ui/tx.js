// t() for a sentence with elements in it, such as a time in bold.
import React from 'react';
import { t } from '../i18n.js';

export function tx(text, vars) {
  return t(text).split(/(\{\w+\})/).map((part, i) => {
    const name = /^\{(\w+)\}$/.exec(part)?.[1];
    return <React.Fragment key={i}>{name && name in vars ? vars[name] : part}</React.Fragment>;
  });
}
