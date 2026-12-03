// Multi-finger touch for gd-play-core (Android). "input" sends one finger only, and raw /dev/input writes are blocked
// on most phones, so this runs like "input" does (app_process as the adb shell user, which may inject input) and
// injects real MotionEvents with several pointers at once.
// Build: javac --release 8 -cp <sdk>/platforms/android-35/android.jar, then d8 --min-api 26 to ../src/gd-multitouch.dex.
// Run: CLASSPATH=/data/local/tmp/gd-multitouch.dex app_process / MultiTouch "d 0 500 1800;s 100;d 1 200 1700;m 1 260 1700;s 900;u 1;u 0"
//   d <id> <x> <y>  finger id goes down     m <id> <x> <y>  finger id moves     u <id>  finger id lifts
//   s <ms>          wait                    x y are screen pixels in the current orientation.
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.MotionEvent;
import java.lang.reflect.Method;
import java.util.ArrayList;

public class MultiTouch {
  static Object im; static Method inject;
  static final ArrayList<int[]> ids = new ArrayList<>();      // [id]
  static final ArrayList<float[]> pos = new ArrayList<>();    // [x, y]
  static long downTime;

  public static void main(String[] args) throws Exception {
    try {
      Class<?> c = Class.forName("android.hardware.input.InputManagerGlobal");
      im = c.getMethod("getInstance").invoke(null);
      inject = c.getMethod("injectInputEvent", android.view.InputEvent.class, int.class);
    } catch (Throwable t) {
      Class<?> c = Class.forName("android.hardware.input.InputManager");
      im = c.getMethod("getInstance").invoke(null);
      inject = c.getMethod("injectInputEvent", android.view.InputEvent.class, int.class);
    }
    for (String cmd : String.join(" ", args).split(";")) {
      String[] p = cmd.trim().split("\\s+");
      if (p.length == 0 || p[0].isEmpty()) continue;
      switch (p[0]) {
        case "s": Thread.sleep(Long.parseLong(p[1])); break;
        case "d": {
          int id = Integer.parseInt(p[1]);
          ids.add(new int[] { id }); pos.add(new float[] { Float.parseFloat(p[2]), Float.parseFloat(p[3]) });
          if (ids.size() == 1) { downTime = SystemClock.uptimeMillis(); send(MotionEvent.ACTION_DOWN); }
          else send(MotionEvent.ACTION_POINTER_DOWN | ((ids.size() - 1) << MotionEvent.ACTION_POINTER_INDEX_SHIFT));
          break;
        }
        case "m": {
          int i = index(Integer.parseInt(p[1]));
          if (i < 0) break;
          pos.get(i)[0] = Float.parseFloat(p[2]); pos.get(i)[1] = Float.parseFloat(p[3]);
          send(MotionEvent.ACTION_MOVE);
          break;
        }
        case "u": {
          int i = index(Integer.parseInt(p[1]));
          if (i < 0) break;
          if (ids.size() == 1) send(MotionEvent.ACTION_UP);
          else send(MotionEvent.ACTION_POINTER_UP | (i << MotionEvent.ACTION_POINTER_INDEX_SHIFT));
          ids.remove(i); pos.remove(i);
          break;
        }
      }
    }
    while (!ids.isEmpty()) { // lift anything still down
      if (ids.size() == 1) send(MotionEvent.ACTION_UP);
      else send(MotionEvent.ACTION_POINTER_UP | ((ids.size() - 1) << MotionEvent.ACTION_POINTER_INDEX_SHIFT));
      ids.remove(ids.size() - 1); pos.remove(pos.size() - 1);
    }
  }

  static int index(int id) { for (int i = 0; i < ids.size(); i++) if (ids.get(i)[0] == id) return i; return -1; }

  static void send(int action) throws Exception {
    int n = ids.size();
    MotionEvent.PointerProperties[] props = new MotionEvent.PointerProperties[n];
    MotionEvent.PointerCoords[] coords = new MotionEvent.PointerCoords[n];
    for (int i = 0; i < n; i++) {
      props[i] = new MotionEvent.PointerProperties(); props[i].id = ids.get(i)[0]; props[i].toolType = MotionEvent.TOOL_TYPE_FINGER;
      coords[i] = new MotionEvent.PointerCoords(); coords[i].x = pos.get(i)[0]; coords[i].y = pos.get(i)[1];
      coords[i].pressure = 1f; coords[i].size = 0.05f; coords[i].touchMajor = 20; coords[i].touchMinor = 20;
    }
    MotionEvent e = MotionEvent.obtain(downTime, SystemClock.uptimeMillis(), action, n, props, coords, 0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_TOUCHSCREEN, 0);
    inject.invoke(im, e, 2); // 2: wait until the app handled it
    e.recycle();
  }
}
