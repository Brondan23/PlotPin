import { describe, expect, it } from 'vitest';
import { childDirectory, parentDirectory } from '../../src/ui/folderPath.js';

describe('Campaign Chooser folder paths', () => {
  it('walks POSIX folders up to the root and stops there', () => {
    expect(parentDirectory('/home/gm/campaigns/barovia')).toBe('/home/gm/campaigns');
    expect(parentDirectory('/home/gm')).toBe('/home');
    expect(parentDirectory('/home/')).toBe('/');
    expect(parentDirectory('/')).toBeNull();
  });

  it('walks Windows drive folders up to the drive root and stops there', () => {
    expect(parentDirectory('C:\\Users\\gm\\campaigns')).toBe('C:\\Users\\gm');
    expect(parentDirectory('C:\\Users')).toBe('C:\\');
    expect(parentDirectory('C:\\')).toBeNull();
    expect(parentDirectory('C:\\Users\\gm\\')).toBe('C:\\Users');
  });

  it('treats a UNC share as a root and stops there', () => {
    expect(parentDirectory('\\\\server\\share\\gm\\campaigns')).toBe('\\\\server\\share\\gm');
    expect(parentDirectory('\\\\server\\share\\gm')).toBe('\\\\server\\share');
    expect(parentDirectory('\\\\server\\share')).toBeNull();
    expect(parentDirectory('\\\\server\\share\\')).toBeNull();
  });

  it('joins child names with the separator of the parent folder', () => {
    expect(childDirectory('/home/gm', 'campaigns')).toBe('/home/gm/campaigns');
    expect(childDirectory('/', 'campaigns')).toBe('/campaigns');
    expect(childDirectory('C:\\Users\\gm', 'campaigns')).toBe('C:\\Users\\gm\\campaigns');
    expect(childDirectory('C:\\', 'campaigns')).toBe('C:\\campaigns');
    expect(childDirectory('\\\\server\\share', 'gm')).toBe('\\\\server\\share\\gm');
  });

  it('returns null when a path has no parent separator to cut at', () => {
    expect(parentDirectory('relative')).toBeNull();
    expect(parentDirectory('')).toBeNull();
  });
});
