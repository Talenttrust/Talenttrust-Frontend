'use client';

import { useId, useState } from 'react';
import { CopyButton } from '@/components/CopyButton';
import {
  groupedAddress,
  identiconSpec,
  shortAddressOf,
} from '@/lib/identicon';

export interface AddressBadgeProps {
  /** Full StrKey; never a truncated form. */
  address: string;
  /** Party name used in labels, e.g. "Client". */
  label?: string;
  /** Accessible name of the copy control; defaults from `label`. */
  copyLabel?: string;
}

/**
 * Identicon + truncated address + expandable full address.
 *
 * The identicon is decorative (`aria-hidden`); screen readers get the full
 * address through a visually hidden span, so verification never depends on
 * the glyph. Sighted users expand the grouped full address for the same
 * check, and the copy button hands over the exact string.
 */
export function AddressBadge({ address, label, copyLabel }: AddressBadgeProps) {
  const [expanded, setExpanded] = useState(false);
  const regionId = useId();
  const spec = identiconSpec(address);

  const name = label ?? 'Address';
  const copy = copyLabel ?? (label ? `Copy ${label.toLowerCase()} address` : 'Copy address');

  return (
    <span className="address-badge">
      {/* Decorative pattern: derived from the full address hash. */}
      <svg
        className="identicon"
        viewBox="0 0 7 5"
        width="28"
        height="20"
        aria-hidden="true"
        focusable="false"
      >
        <rect width="7" height="5" fill={spec.background} />
        {spec.cells.map((filled, i) => {
          if (!filled) return null;
          const row = Math.floor(i / 3);
          const col = i % 3;
          return (
            <g key={i}>
              <rect x={col} y={row} width="1" height="1" fill={spec.foreground} />
              <rect x={6 - col} y={row} width="1" height="1" fill={spec.foreground} />
            </g>
          );
        })}
      </svg>

      <span className="mono address-badge-short">{shortAddressOf(address)}</span>

      {/* Full address always available to assistive tech. */}
      <span className="sr-only">{`${name}: ${address}`}</span>

      <button
        type="button"
        className="btn btn-secondary btn-sm address-badge-toggle"
        aria-expanded={expanded}
        aria-controls={regionId}
        onClick={() => setExpanded((open) => !open)}
      >
        {expanded ? 'Hide full address' : 'Show full address'}
      </button>

      {expanded && (
        <span id={regionId} className="mono address-badge-full" aria-hidden="true">
          {groupedAddress(address)}
        </span>
      )}

      <CopyButton value={address} label={copy} />
    </span>
  );
}
