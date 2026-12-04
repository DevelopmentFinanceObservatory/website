// Tailwind, for the docs sheet only (src/app/(site)/docs/docs.css). The
// plugin leaves a sheet without Tailwind directives as it is, so the site's
// SCSS passes through unchanged.
const config = {
    plugins: {
        '@tailwindcss/postcss': {},
    },
};

export default config;
