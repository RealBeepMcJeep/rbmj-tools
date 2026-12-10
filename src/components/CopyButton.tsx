import { useState } from 'react';
import { copyToClipboard } from '../lib/download';
import { IconCheck, IconCopy } from './Icons';

interface CopyButtonProps {
  text: string;
  label?: string;
  copiedLabel?: string;
  className?: string;
  disabled?: boolean;
}

export function CopyButton({
  text,
  label = 'Copy',
  copiedLabel = 'Copied',
  className = 'btn btn-secondary btn-sm',
  disabled = false,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  const handleClick = async () => {
    if (!text) return;
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  };

  return (
    <button
      type="button"
      className={className}
      onClick={handleClick}
      disabled={disabled || !text}
    >
      {copied ? <IconCheck /> : <IconCopy />}
      <span>{copied ? copiedLabel : label}</span>
    </button>
  );
}
