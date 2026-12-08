# Glasswork（第三方代码）

来自 https://github.com/kubai087/glasswork v1.1.0，MIT 许可证（见 LICENSE）。拷贝后只改了一处：`refract.js` 的 `createRefraction` 多了一个 `maxScale` 选项（画布最多几倍分辨率，原来固定 2），用于手机省电提速。

- `lens.js`：边缘折射（SVG 位移贴图 + `backdrop-filter: url()`，只在 Chromium 内核里生效）
- `refract.js`：同样的折射用 WebGL 画出来，给 Safari / iOS / Firefox 用

材质（glass.css 的四条声明）已经并入 `src/ui/styles.css` 的「液态玻璃」一节。
