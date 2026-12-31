// expo-router/entry shows the app. The task starts only the engine, without a page
// (EngineStarter.java).
import 'expo-router/entry'
import { AppRegistry } from 'react-native'
import { startInBackground } from './app/index'

AppRegistry.registerHeadlessTask('PearGuardEngine', () => startInBackground)
