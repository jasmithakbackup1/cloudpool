import { describe, expect, it } from 'vitest';
import { isGooglePhotosContentUrl, safeTransferFilename } from './photosTransfer';

describe('Google Photos transfer safety', () => {
  it('accepts only https Google content hosts', () => {
    expect(isGooglePhotosContentUrl('https://lh3.googleusercontent.com/abc=d')).toBe(true);
    expect(isGooglePhotosContentUrl('http://lh3.googleusercontent.com/abc')).toBe(false);
    expect(isGooglePhotosContentUrl('https://evil.example.com/googleusercontent.com')).toBe(false);
    expect(isGooglePhotosContentUrl('https://googleusercontent.com.evil.io/x')).toBe(false);
    expect(isGooglePhotosContentUrl('https://user:pw@lh3.googleusercontent.com/x')).toBe(false);
    expect(isGooglePhotosContentUrl('https://169.254.169.254/latest')).toBe(false);
    expect(isGooglePhotosContentUrl(42)).toBe(false);
  });

  it('sanitizes filenames', () => {
    expect(safeTransferFilename('../a/b.jpg', 'x')).not.toMatch(/[/\\]|\.\./);
    expect(safeTransferFilename('', 'photo.jpg')).toBe('photo.jpg');
  });
});
