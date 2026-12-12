package fr.onewordinsong.app;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Plugin maison : multijoueur en réseau local (à enregistrer avant le démarrage du pont).
        registerPlugin(LanPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
