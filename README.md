# Beautify

A desktop makeup recommendation app built with Electron. Browse real makeup products, filter them, get quick recommendations or a budget bundle, and keep a shopping cart.

Final project for OOP 2923, Diploma in Computer Science, Kolej Profesional MARA Beranang. Gold, B-VIC 2026.

## Features

- **Browse and search** makeup products by name
- **Filters**: brand, product type, colour and sort order
- **Recommendations** in two modes: *Quick Pick* and *Budget Bundle*
- **Product details** page for each item
- **Shopping cart**

Product data comes from the free [Makeup API](http://makeup-api.herokuapp.com/), so an internet connection is needed. No API key is required.

## Run it

You need [Node.js](https://nodejs.org/) installed.

```bash
npm install
npm start
```

## Build a Windows app

```bash
npx electron-packager . Beautify --platform=win32 --arch=x64 --out=dist
```

The app appears in `dist/`.

## Project structure

```
main.js            Electron main process (opens the window)
renderer/
  index.html/.js   Home: search, filters, recommendations
  details.html/.js Product details
  cart.html/.js    Shopping cart
  style.css        Styles
```

## Author

**Mohamad Danish bin Mahfoz** · [github.com/AstroBoiiiii](https://github.com/AstroBoiiiii)
