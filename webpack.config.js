const path = require('path');
const HtmlWebpackPlugin = require('html-webpack-plugin');

module.exports = {
  mode: 'development', // Or 'production' for builds
  entry: './src/index.js', // Adjusted path
  output: {
    filename: 'bundle.js',
    path: path.resolve(__dirname, 'dist'), // Adjusted path to root dist/
    clean: true,
  },
  module: {
    rules: [
      {
        test: /\.js$/,
        exclude: /node_modules/,
        use: {
          loader: 'babel-loader',
          options: {
            // Babel options are in babel.config.js
          }
        }
      }
    ]
  },
  plugins: [
    new HtmlWebpackPlugin({
      template: './src/index.html', // Adjusted path
      filename: 'index.html',
      inject: 'body'
    })
  ],
  devServer: {
    static: {
      directory: path.join(__dirname, 'dist'), // Adjusted path for dev server
    },
  },
};