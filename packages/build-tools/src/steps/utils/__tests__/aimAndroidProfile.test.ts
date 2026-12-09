import { findAimDisplayProfile } from '../aimAndroidProfile';

const catalog = `<d:devices xmlns:d="http://schemas.android.com/sdk/devices/9">
<d:device><d:id>pixel_9</d:id><d:name>Pixel 9</d:name><d:hardware><d:screen>
<d:dimensions><d:x-dimension>1080</d:x-dimension><d:y-dimension>2424</d:y-dimension></d:dimensions>
<d:pixel-density>420dpi</d:pixel-density><d:xdpi>428</d:xdpi><d:ydpi>424</d:ydpi>
</d:screen></d:hardware></d:device></d:devices>`;

it('uses the SDK geometry, logical density and physical DPI', () => {
  expect(findAimDisplayProfile(catalog, 'pixel_9')).toBe(
    'width=1080\nheight=2424\ndensity=420\nxdpi=428\nydpi=424\n'
  );
  expect(findAimDisplayProfile(catalog.replace('420dpi', 'xxhdpi'), 'pixel_9')).toContain(
    'density=480\n'
  );
  expect(findAimDisplayProfile(catalog, 'other')).toBeUndefined();
});

it('applies the job display overrides without changing the physical DPI', () => {
  expect(
    findAimDisplayProfile(catalog, 'pixel_9', { width: 720, height: 1600, density: 300 })
  ).toBe('width=720\nheight=1600\ndensity=300\nxdpi=428\nydpi=424\n');
});
