# 登录页 HTML Demo

任务：以现有 LoginView.vue 的内容与行为语义，重新设计独立 HTML 原型。

主要问题：用户如何快速确认工作空间并登录？视觉焦点为用户名、密码和登录按钮。

内容：AIO DataCenter、组织账号、密码显隐、记住用户名、管理员重置密码说明、本机或远程连接设置、桌面窗口控制语义。

尺寸：1440×900、768×1024、375×812。允许小屏纵向滚动，不允许横向溢出。

约束：每个方向为单文件 HTML，图标内嵌，无框架、无远程图片和字体。演示输入只在当前页面使用；可选记住用户名，密码不持久化。禁用 JavaScript 时登录输入与提交保持停用，避免表单误发。

Modern Web Guidance：autofill-sign-in-form、forms。使用原生 form/label/input/button、required、username/current-password 自动填充、关闭账号自动改写、可见焦点、aria-pressed 密码显隐、aria-live 反馈、提交后防重入和中文输入法组合状态保护。

设计母题取自内容：A 为单据流转，B 为业务汇入数据中心，C 为桌面软件的紧凑账号入口。

设计抽签：achromatic-ledger，seed 2115097084。C 保留该方向的中性主按钮与平面层级；A/B 为用户比较而分别引入既有品牌蓝和深色场景，不把抽签配色强加于全部方向。表单高度按 modern-web-guidance 的触控要求提升至 52px。
