import React from 'react';

interface MoneyDeckLogoProps {
  className?: string;
}

export function MoneyDeckLogo({ className = 'w-7 h-7' }: MoneyDeckLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect x="4" y="4" width="56" height="56" rx="10" fill="#0A0D0F" stroke="#2C1F12" strokeWidth="2" />
      <path
        d="M11 16V11H16M48 11H53V16M53 48V53H48M16 53H11V48"
        stroke="#FF8A00"
        strokeWidth="2.4"
        strokeLinecap="square"
      />
      <polygon
        points="32,52 14,42.5 32,33 50,42.5"
        fill="#161D24"
        stroke="#3FB950"
        strokeWidth="2.4"
        strokeLinejoin="miter"
      />
      <polygon
        points="32,42 14,32.5 32,23 50,32.5"
        fill="#1A1510"
        stroke="#FF8A00"
        strokeWidth="2.4"
        strokeLinejoin="miter"
      />
      <polygon points="32,32 14,22.5 32,13 50,22.5" fill="#FF8A00" />
      <path
        d="M23.5 25L28 19.5L32 24L36 19.5L40.5 25"
        stroke="#0A0D0F"
        strokeWidth="2.8"
        strokeLinecap="square"
        strokeLinejoin="miter"
      />
    </svg>
  );
}
