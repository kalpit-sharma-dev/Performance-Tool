import assert from 'node:assert/strict';
import test from 'node:test';
import { parseDebuggerd, parseStackshotJson, parseStackshotText, stacksToHotspots } from './stackSample';

const STACKSHOT = `
Example [440] 2 threads
  Thread 101 main runnable cpu 0.010s user, 0.002s sys
    0 libsystem_kernel.dylib mach_msg2_trap + 0x8
    1 UIKitCore -[UIApplication _run] + 0x10
  Thread 102 com.apple.uikit.eventfetch waiting
    0 libsystem_kernel.dylib kevent + 0x8
SpringBoard [90] 1 threads
  Thread 1 main waiting
    0 libsystem_kernel.dylib mach_msg + 0x8
`;

test('stackshot text keeps the profiled process and its thread frames', () => {
  const threads = parseStackshotText(STACKSHOT, 'Example');
  assert.equal(threads.length, 2);
  assert.equal(threads[0].name, 'main');
  assert.equal(threads[0].frames[1], 'UIKitCore -[UIApplication _run] + 0x10');
  assert.equal(threads[1].state, 'waiting');
  const hotspots = stacksToHotspots(threads);
  assert.equal(hotspots.flames[0].name, 'libsystem_kernel.dylib mach_msg2_trap + 0x8');
});

test('raw stackshot json keeps addresses when symbols are absent', () => {
  const threads = parseStackshotJson(JSON.stringify({
    task_snapshots: {
      440: {
        task_snapshot: { ts_p_comm: 'Example' },
        thread_snapshots: {
          101: {
            pth_name: 'main',
            thread_snapshot: { ths_state: 4 },
            user_stack_frames: [{ lr: 0x1000 }, { lr: 0 }],
          },
        },
      },
    },
  }), 'Example', 440);
  assert.equal(threads[0].frames[0], '0x1000');
  assert.equal(threads[0].state, 'runnable');
});

test('debuggerd keeps native frames and ignores a denied dump', () => {
  const threads = parseDebuggerd(`
"main" prio=5 tid=1 Native
  | sysTid=4321
  | state=S
  native: #00 pc 000000000008a12c  /apex/com.android.runtime/lib64/bionic/libc.so (syscall+28)
  native: #01 pc 0000000000010000  /system/lib64/libandroid_runtime.so (android::run+16)
`);
  assert.equal(threads[0].tid, 4321);
  assert.equal(threads[0].frames[0], 'libc.so syscall+28');
  assert.deepEqual(parseDebuggerd('debuggerd: permission denied'), []);
});
