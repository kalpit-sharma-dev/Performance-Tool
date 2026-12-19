import assert from 'node:assert/strict';
import test from 'node:test';
import { isBlockedTap, isSafeTourControl, nextUiTap, parseUiAutomator, parseVisibleViews } from './uiExplore';

const dump = `<?xml version='1.0'?>
<hierarchy>
  <node text="Accounts" resource-id="com.example.mobile:id/accounts" class="android.widget.Button" package="com.example.mobile" clickable="true" enabled="true" bounds="[10,20][110,80]" />
  <node text="Pay now" resource-id="com.example.mobile:id/pay" class="android.widget.Button" package="com.example.mobile" clickable="true" enabled="true" bounds="[10,90][110,150]" />
  <node text="Other app" resource-id="com.other:id/x" class="android.widget.Button" package="com.other" clickable="true" enabled="true" bounds="[10,160][110,220]" />
  <node text="" content-desc="Open menu" resource-id="" class="android.widget.ImageButton" package="com.example.mobile" clickable="true" enabled="true" bounds="[200,20][260,80]" />
  <node text="Hidden" resource-id="" class="android.widget.TextView" package="com.example.mobile" clickable="false" enabled="true" bounds="[10,230][110,280]" />
</hierarchy>`;

test('uiautomator taps stay on the profiled app and skip payment controls', () => {
  const taps = parseUiAutomator(dump, 'com.example.mobile');
  assert.deepEqual(
    taps.map((tap) => tap.label),
    ['Accounts', 'Open menu']
  );
  assert.equal(taps[0].x, 60);
  assert.equal(taps[0].y, 50);
  assert.equal(isBlockedTap('Confirm transfer'), true);
  assert.equal(isBlockedTap('Accounts'), false);
  assert.equal(nextUiTap(taps, new Set(['Accounts:60:50']))?.label, 'Open menu');
});

test('a jank view dump keeps resource ids and drops the other app', () => {
  const views = parseVisibleViews(
    `<?xml version='1.0'?>
<hierarchy>
  <node class="android.widget.FrameLayout" package="com.example.mobile" bounds="[0,0][1080,1920]">
    <node text="Accounts" resource-id="com.example.mobile:id/account_list" class="androidx.recyclerview.widget.RecyclerView" package="com.example.mobile" scrollable="true" clickable="false" bounds="[0,80][1080,1600]" />
    <node text="Other" resource-id="com.other:id/x" class="android.widget.TextView" package="com.other" bounds="[0,0][10,10]" />
  </node>
</hierarchy>`,
    'com.example.mobile'
  );
  assert.equal(views.some((view) => view.resourceId === 'account_list' && view.scrollable && view.className === 'RecyclerView'), true);
  assert.equal(views.some((view) => view.resourceId === 'x'), false);
});

test('the screen tour skips controls that stop or erase the capture', () => {
  assert.equal(isSafeTourControl('Refresh devices'), true);
  assert.equal(isSafeTourControl('CPU'), true);
  assert.equal(isSafeTourControl('Stop & Save Session'), false);
  assert.equal(isSafeTourControl('Clear'), false);
  assert.equal(isSafeTourControl('Delete selected'), false);
  assert.equal(isSafeTourControl('Pause'), false);
  assert.equal(isSafeTourControl('Replay sample capture'), false);
  assert.equal(isSafeTourControl('Start device profile'), false);
  assert.equal(isSafeTourControl('Load Session'), false);
  assert.equal(isSafeTourControl('Active'), false);
  assert.equal(isSafeTourControl('Open Live Profiler'), false);
  assert.equal(isSafeTourControl('Apply 30d Retention Policy'), false);
  assert.equal(isSafeTourControl('Push Sample'), false);
  assert.equal(isSafeTourControl('New Session'), false);
  assert.equal(isSafeTourControl('Rename'), false);
  assert.equal(isSafeTourControl('Save name'), false);
  assert.equal(isSafeTourControl('Auto'), false);
  assert.equal(isSafeTourControl('Manual'), false);
  assert.equal(isSafeTourControl('AES'), false);
  assert.equal(isSafeTourControl('JSON'), false);
  assert.equal(isSafeTourControl('Print / PDF'), false);
  assert.equal(isSafeTourControl('CPU'), true);
});
