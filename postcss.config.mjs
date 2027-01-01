// The plugin leaves a sheet without Tailwind directives as it is, and so the site's SCSS.
const config = {
    plugins: {
        '@tailwindcss/postcss': {},
    },
};

export default config;
