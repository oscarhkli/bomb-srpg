import Phaser from 'phaser';
import './style.css';
import { startGame } from './boot';

startGame(document.getElementById('webgl-required'), config => new Phaser.Game(config));
