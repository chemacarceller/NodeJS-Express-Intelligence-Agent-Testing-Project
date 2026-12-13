// Loads environment variables from a secret file named .env into the Node.js process.env object
require('dotenv').config();

// Import Express.js, the most popular web framework for Node.js.
const express = require('express');

// Import the `cors` package, which is a middleware for Express used to enable and configure CORS
// (Cross-Origin Resource Sharing).
// For security reasons, web browsers enforce the "Same-Origin Policy" 
// and block requests made from a domain or port different from that of the server.
// By importing and using CORS in your server, you inform the browser which external origins 
// are permitted to consume your API.
const cors = require('cors');

// Import the native Node.js 'path' module, which contains tools for managing, combining, 
// and manipulating file and folder paths.
const path = require('path');

// creates an instance of the Express application and stores it in the variable named `app`.
const app = express();
app.locals.title = 'Intelligence Agent Web Site';

// Imports a plugin for the EJS template engine.
// Its main function is to allow you to use a common base layout
// as a template that already includes the navigation menu and footer,
// so you don't have to repeat that same HTML code on every page of your site.
const expressLayouts = require('express-ejs-layouts');

// EJS template engine configuration
app.set('view engine', 'ejs');

// Change EJS template path
app.set('views', path.join(__dirname, 'MVC', 'views'));

// Extract the <style> and <link> elements from the child views to place them in the <head> of the global layout
app.set("layout extractStyles", true); 

app.set('view cache', false);

// Specifies the origins from which access to this REST API is permitted
app.use(cors({
    origin: '*', 
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization']
}));


// It is an Express middleware that allows your server to understand and process data received in JSON format.
app.use(express.json());

// It is an Express middleware that allows your server to understand and process data sent from native HTML forms.
app.use(express.urlencoded({ extended: true }));

// Serve static files (CSS, images, client-side JS) from the 'public' folder
app.use(express.static(path.join(__dirname, 'public')));

// We enable the template system (Layouts) to have a common base design.
app.use(expressLayouts); 

// We enable the template system (Layouts) to have a common base design.
app.use(expressLayouts); 

// Loads and connects the main router (route aggregator from the routes folder)
// The home route is managed via an WebRoutes.js file located within ./routes
const WebRoutes = require('./routes/WebRoutes');
app.use('/', WebRoutes);

// The AJAX routes (classes that return res.json) managed via an ApiRoyes.js file located within ./routes
const ApiRoutes = require('./routes/IAgentRoutes');
app.use('/api', ApiRoutes); 

// To have /react point directly to frontend/public:
app.use('/react', express.static(path.join(__dirname, 'frontend', 'public')));

// Servir tus archivos públicos habituales (CSS, imágenes, model.glb)
app.use(express.static(path.join(__dirname, 'public')));

// It serves to efficiently silence the automatic requests that web browsers make when looking for your website's icon (the favicon).
app.get('/favicon.ico', (req, res) => res.status(204).end());


module.exports = app;